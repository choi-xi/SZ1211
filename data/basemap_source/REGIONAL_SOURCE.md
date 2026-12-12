# 区域底图来源（显示专用）

`regional_context.geojson` 是从本机 `basemap-data 2.0.0` 的 GSHHG intermediate (`i`) 海岸线与配套路网之外的 WDBII 河流资料中裁切、简化导出的区域子集。并非商业街道瓦片。作者 Paul Wessel 与 Walter H. F. Smith；GSHHG 发布于 GNU LGPL，随附许可。再生成脚本 `scripts/export_regional_context.py`；原始数据见 https://www.soest.hawaii.edu/wessel/gshhg/ 与 https://www.ngdc.noaa.gov/mgg/shorelines/shorelines.html 。下载及安装 Basemap-data 可重新生成。该子集为修改版，仅供底图显示，不代表历史岸线、精确行政区划或可测量边界。深圳市界及道路仍使用原项目提供的资料。原项目约2万条道路只覆盖深圳样区，不虚构外围路网。
