"""Read the member handoffs without importing their scripts or rewriting their files."""
from collections import Counter
import csv
from dataclasses import dataclass
import hashlib
import io
import json
import math
from pathlib import Path
from typing import Protocol

import numpy as np
from rasterio.warp import transform

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / "config/rent_workflow.json"
CONFIG = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
UNIT = "元/㎡·月"
UNIT_LABELS = {UNIT, "元/平方米/月"}
FIELDS = ("sample_id", "rent_type", "longitude", "latitude", "rent_month_m2",
          "observation_date", "district", "source_count")
VERSIONS = ("version", "metadata_version")


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


@dataclass
class RentData:
    metadata: dict
    rows: list
    quality: dict


class RentAdapter(Protocol):
    def read(self, dataset: str) -> RentData:
        """Return standardized rows and provenance for a registered input."""


def commercial_metadata(doc):
    return doc["period"], doc["source"], doc["unit"], (
        all(field in doc["raw_crs"] for field in ("x_84", "y_84", "WGS84")) and doc["crs"] == "EPSG:4326"
    )


def office_metadata(doc):
    """Judge by the member's explicit CRS declaration plus the independent
    verification record, not by loose substrings like "试读"."""
    declared = doc["coordinate_crs_points"].startswith("WGS84")
    record = office_coordinate_record()
    verified = (record is not None and record.get("status") == "confirmed"
                and record.get("dataset") == "office"
                and CONFIG["datasets"]["office"]["input_crs"] == record.get("epsg"))
    return doc["observation_time"], doc["source_file"], doc["rent_unit_output"], declared and verified


OFFICE_CHECK_RECORD = ROOT / "data/qa/office_coordinate_verification.json"


def office_coordinate_record():
    """Return the independent office CRS verification record, or None when
    absent/invalid. The member handoff itself is never modified."""
    try:
        record = json.loads(OFFICE_CHECK_RECORD.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or record.get("check_version") != 1:
        return None
    return record


def residential_metadata(doc):
    return doc["observation_period"], doc["data_source"]["file_name"], doc["rent_unit"]["analysis"], (
        "EPSG:4490" in doc["crs"]["input"] and "EPSG:4326" in doc["crs"]["output"]
    )


METADATA_ADAPTERS = {"commercial": commercial_metadata, "office": office_metadata,
                     "residential": residential_metadata}


def numeric_text(value):
    try:
        return float(value)
    except (ValueError, TypeError):
        return math.nan


class DeliveredHandoffs:
    def __init__(self, root=None):
        self.root = root if root is not None else ROOT / "data/rent_results"

    def read(self, dataset):
        if not isinstance(dataset, str) or dataset not in CONFIG["datasets"]:
            raise ValueError("未知租金数据集")
        entry = CONFIG["datasets"][dataset]
        base = self.root / entry["handoff"]
        points_path = base / "data/cleaned.csv"
        metadata_path = base / "config/metadata.json"
        for path in (points_path, metadata_path):
            if not path.is_file():
                raise ValueError(f'{entry["label"]}交付缺少 {entry["handoff"]}/{path.relative_to(base).as_posix()}')
        points_bytes, metadata_bytes = points_path.read_bytes(), metadata_path.read_bytes()
        doc = json.loads(metadata_bytes.decode("utf-8-sig"))
        try:
            period, source, unit, coordinates_documented = METADATA_ADAPTERS[dataset](doc)
            if dataset == "office" and isinstance(source, str) and source.startswith("data/"):
                source = "《深圳市办公出租数据2024年.xlsx》 · " + source
        except (KeyError, TypeError, AttributeError):
            period, source, unit, coordinates_documented = None, None, None, False
        metadata = {
            **entry, "dataset": dataset, "period": period, "source": source,
            "unit": UNIT if isinstance(unit, str) and unit in UNIT_LABELS else None, "declared_unit": unit,
            "crs": entry["input_crs"] if coordinates_documented else None,
            "display_crs": CONFIG["display_crs"], "input_stage": "member_cleaned_points",
            "points_path": f'data/rent_results/{entry["handoff"]}/data/cleaned.csv',
            "metadata_path": f'data/rent_results/{entry["handoff"]}/config/metadata.json',
            "version": digest(points_bytes), "metadata_version": digest(metadata_bytes),
        }
        issues = []
        if metadata["unit"] != UNIT or not coordinates_documented:
            issues.append("交付声明缺少可核实的租金单位或输入坐标基准")
        if not all(isinstance(v, str) and v.strip() for v in (period, source)) or str(entry["year"]) not in period:
            issues.append("缺少数据来源，或观测时期与登记年份不一致")
        reader = csv.DictReader(io.StringIO(points_bytes.decode("utf-8-sig"), newline=""), strict=True)
        fields = reader.fieldnames or []
        missing = set(FIELDS[:6]) - set(fields)
        if missing or len(set(fields)) != len(fields):
            issues.append(f"CSV 缺少必需字段或有重复列名：{sorted(missing)}")
        rows, invalid, ids = [], Counter(), set()
        west, south, east, north = CONFIG["study_bbox"]
        input_count = 0
        for raw in reader:
            input_count += 1
            sample_id = (raw.get("sample_id") or "").strip()
            x, y, rent = (numeric_text(raw.get(k)) for k in FIELDS[2:5])
            count = (raw.get("source_count") or "").strip()
            if None in raw or any(value is None for value in raw.values()):
                invalid["invalid_csv_row"] += 1
            elif not sample_id or sample_id in ids:
                invalid["invalid_sample_id"] += 1
            elif not (west <= x <= east and south <= y <= north):
                invalid["invalid_coordinate"] += 1
            elif not number(rent) or rent <= 0:
                invalid["invalid_rent"] += 1
            elif (raw.get("rent_type") != dataset or raw.get("observation_date") != entry["observation_date"]
                  or (count and not (count.isascii() and count.isdecimal() and 0 < int(count)))):
                invalid["metadata_mismatch"] += 1
            else:
                ids.add(sample_id)
                rows.append(dict(zip(FIELDS, (sample_id, dataset, x, y, rent, raw["observation_date"],
                                              raw.get("district") or "未分区", int(count) if count else None))))
        if invalid:
            issues.append(f"点位质量校验失败：{dict(invalid)}")
        if len(rows) != entry["expected_count"] or input_count != len(rows):
            issues.append(f"实际有效样本 {len(rows)} 与登记规模 {entry['expected_count']} 不一致")
        quality = {"input_count": input_count, "valid_count": len(rows), "fields": fields,
                   "invalid": dict(invalid), "issues": issues,
                   "coordinate_duplicates": len(rows) - len({(r["longitude"], r["latitude"]) for r in rows}),
                   "analysis_ready": not issues,
                   "formal_ready": not issues and entry["coordinate_status"] == "documented"}
        return RentData(metadata, rows, quality)


class DynamicAdapter:
    def __init__(self):
        self.builtin = DeliveredHandoffs()
    @property
    def imported(self):
        from .importer import ImportedAdapter
        return ImportedAdapter()
    def keys(self):
        return list(CONFIG["datasets"]) + self.imported.keys()
    def read(self, key):
        return self.builtin.read(key) if key in CONFIG["datasets"] else self.imported.read(key)

ADAPTER = DynamicAdapter()


def inspect(dataset):
    data = ADAPTER.read(dataset)
    return {"metadata": data.metadata, "quality": data.quality}


def project(data, region):
    xx, yy = transform(data.metadata["crs"], CONFIG["projection"],
                       [r["longitude"] for r in data.rows], [r["latitude"] for r in data.rows])
    coordinates = np.column_stack((xx, yy))
    if not np.isfinite(coordinates).all():
        raise ValueError("米制投影产生无效坐标")
    cut = CONFIG["split_easting_m"]
    return [{**row, "x": float(x), "y": float(y)} for row, (x, y) in zip(data.rows, coordinates)
            if region == "all" or (x < cut) == (region == "west")]

