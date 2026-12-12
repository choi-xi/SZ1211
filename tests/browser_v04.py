
import sys, time, json, shutil, urllib.request, urllib.error, urllib.parse, re, base64
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(sys.argv[1])
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':1440,'height':900},device_scale_factor=1)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    def actual_fetch(url,options=None):
        options=options or {}
        url=urllib.parse.urljoin('http://127.0.0.1:18764/',url)
        data=options.get('body')
        request=urllib.request.Request(url,data=data.encode() if data else None,headers={'Content-Type':'application/json'},method=options.get('method','GET'))
        try:
            with urllib.request.urlopen(request,timeout=10) as resp:return {'status':resp.status,'body':base64.b64encode(resp.read()).decode(),'type':resp.headers.get('Content-Type','application/octet-stream')}
        except urllib.error.HTTPError as exc:return {'status':exc.code,'body':base64.b64encode(exc.read()).decode(),'type':'application/json'}
    page.expose_function('actualFetch',actual_fetch)
    markup=(root/'web'/'index.html').read_text(encoding='utf-8')
    markup=re.sub(r'<link rel="stylesheet"[^>]*>','',markup)
    markup=markup.replace('<script src="app.js"></script>','')
    page.set_content(markup)
    page.add_style_tag(path=str(root/'web'/'legacy-design.css'))
    page.add_style_tag(path=str(root/'web'/'app.css'))
    page.evaluate("""() => {window.__FORCE_SVG=true;window.fetch=async (url,options={})=>{const r=await window.actualFetch(String(url),options);return new Response(Uint8Array.from(atob(r.body),c=>c.charCodeAt(0)),{status:r.status,headers:{"Content-Type":r.type}})}}""")
    page.add_script_tag(path=str(root/'web'/'app.js'))

    page.wait_for_selector('#fallback svg image',timeout=30000)
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('建设用地面积')")
    assert page.locator('#nav button').count()==6
    assert page.locator('#ht-year-num').inner_text()=='1980'
    out=root/'docs'/'v04';out.mkdir(exist_ok=True)
    page.locator('[data-hview="trajectory"]').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('首尾净位移')")
    assert '4.2' in page.locator('#panel-content').inner_text()
    assert page.locator('#fallback g[data-kind="centers"] circle').count()==12
    page.screenshot(path=str(out/'trajectory.png'))
    page.locator('[data-hview="matrix"]').click()
    page.wait_for_selector('.matrix-table',timeout=12000)
    assert '980' in page.locator('#matrix-result').inner_text()
    assert page.locator('.matrix-table tbody tr').count()==7
    page.screenshot(path=str(out/'matrix.png'))
    page.locator('#matrix-start').select_option('2000')
    page.locator('#matrix-query').click()
    page.wait_for_function("document.querySelector('#matrix-result').textContent.includes('2000—2023')")
    assert '399' in page.locator('#matrix-result').inner_text()
    page.locator('#matrix-start').select_option('2023')
    page.locator('#matrix-query').click()
    page.wait_for_function("document.querySelector('#matrix-result').textContent.includes('期初必须早于期末')")
    page.locator('[data-mode="market"]').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('土地市场阶段分析')")
    assert '462.28' in page.locator('#panel-content').inner_text()
    page.locator('#market-year').select_option('2013')
    page.locator('.phase-list').scroll_into_view_if_needed()
    page.screenshot(path=str(out/'market.png'))
    page.locator('[data-mode="rent"]').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('尚未收到')")
    assert page.locator('#legend').is_hidden()
    assert page.locator('#fallback g[data-kind="centers"] circle').count()==0
    assert page.locator('#slider-ht').is_disabled()
    page.screenshot(path=str(out/'rent_pending.png'))
    for id in ['office','residential']:
        page.locator(f'[data-group="{id}"]').click()
        page.wait_for_function(f"document.querySelector('#panel-content').textContent.includes('data/group_results/{id}/')")
    page.locator('[data-mode="composite"]').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('data/group_results/composite/')")
    page.screenshot(path=str(out/'composite_pending.png'))
    # Exercise a real GeoJSON/metrics artifact through the common display contract.
    # Temporary fixture based on actual historical data, explicitly labelled TEST ONLY.
    d=root/'data/group_results/composite'
    mfile=d/'manifest.json';gfile=d/'test_trajectory.geojson'
    gfile.write_bytes((root/'web/research/centroids.geojson').read_bytes())
    fixture={"schema_version":1,"module":"composite","metadata":{"title":"TEST ONLY 历史轨迹","period":"1980—2023","source":"真实历史数据，仅测试协议","method":"测试","region":"深圳共同格网","unit":"km","limitations":"不是租金研究成果","crs":"EPSG:4326"},"metrics":[{"label":"历史净位移","value":4.201311818944679,"unit":"km"}],"findings":["真实历史数据，仅测试"],"artifacts":[{"type":"geojson","label":"测试轨迹","path":gfile.name,"legend":[{"label":"轨迹","color":"#f0d4a0"}]}]}
    try:
        mfile.write_text(json.dumps(fixture,ensure_ascii=False),encoding="utf-8")
        page.locator('#group-refresh').click()
        page.wait_for_function("document.querySelector('#panel-content').textContent.includes('TEST ONLY')")
        page.wait_for_function("document.querySelectorAll('#fallback g[data-kind=centers] circle').length===12")
        assert '轨迹' in page.locator('#legend').inner_text()
    finally:
        mfile.unlink(missing_ok=True);gfile.unlink(missing_ok=True)
    page.locator('#group-refresh').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('尚未收到')")
    assert page.locator('#fallback g[data-kind=centers] circle').count()==0
    page.locator('[data-mode="history"]').click()
    page.wait_for_selector('.matrix-table',timeout=20000)
    assert not page.locator('#slider-ht').is_disabled()
    page.locator('[data-hview="overview"]').click()
    page.wait_for_function("document.querySelector('#panel-content').textContent.includes('建设用地面积')")
    page.locator('[data-mode="workflow"]').click()
    page.wait_for_selector('#make-plan')
    page.locator('#start-year').fill('2011')
    page.locator('#make-plan').click()
    page.wait_for_selector('#approve',timeout=10000)
    assert '2010' in page.locator('#plan-slot').inner_text()
    page.locator('#start-year').fill('2000')
    page.locator('#make-plan').click()
    page.wait_for_function("document.querySelector('#plan-slot').textContent.includes('2000—2023')")
    page.locator('#approve').click()
    page.wait_for_function("document.querySelector('#run-slot').textContent.includes('5/5 通过')",timeout=20000)
    page.locator('[data-mode="transfer"]').click()
    page.locator('#transfer-run').click()
    page.wait_for_selector('#show-target',timeout=20000)
    assert not errors,errors
    browser.close()
    print("PASS: V0.4 six tabs, real centroid map, 66-pair matrix UI, invalid range, market stages, pending and ready result contract, removal of previous layer, existing real workflow and transfer.")
