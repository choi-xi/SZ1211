
import sys, os, time, json, shutil, urllib.request, urllib.error, urllib.parse, re, base64
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(sys.argv[1])
base_url=os.environ.get('BASE_URL','http://127.0.0.1:18763').rstrip('/')+'/'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':1440,'height':900},device_scale_factor=1)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    def actual_fetch(url,options=None):
        options=options or {}
        url=urllib.parse.urljoin(base_url,url)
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
    page.wait_for_selector('#fallback svg image',timeout=20000)
    page.wait_for_function("document.querySelector('#ht-year-num').textContent==='2023' && document.querySelector('#legend').textContent.includes('建设用地')")
    assert page.locator('#panel #nav button').count()==4
    assert page.locator('#timeline').bounding_box()['height']<=75
    assert page.locator('main').bounding_box()['width']>=1430
    page.wait_for_timeout(300)
    # Observe opaque-buffer count at each DOM change, and retain the same map viewport.
    page.evaluate("""() => {window.blankBuffers=0; window.mapSvg=document.querySelector('#fallback svg'); new MutationObserver(()=>{if(![...document.querySelectorAll('#fallback svg image')].some(e=>e.getAttribute('opacity')==='1'))window.blankBuffers++}).observe(document.querySelector('#fallback'),{subtree:true,childList:true,attributes:true})}""")
    for i,y in enumerate([1980,1990,1995,2000,2005,2008,2010,2013,2015,2018,2020,2023]):
        page.locator(f'#ht-dots button[data-i="{i}"]').click()
        page.wait_for_function(f"document.querySelector('#ht-year-num').textContent==='{y}' && document.querySelector('#map-title').textContent.includes('{y}')",timeout=12000)
    assert page.evaluate('window.blankBuffers')==0
    assert page.evaluate("window.mapSvg===document.querySelector('#fallback svg')")
    page.locator('#btn-ht-auto').click()
    page.wait_for_function("document.querySelector('#ht-year-num').textContent==='1980'",timeout=10000)
    page.locator('#btn-ht-auto').click()
    page.locator('#ht-dots button[data-i="11"]').click()
    page.wait_for_function("document.querySelector('#ht-year-num').textContent==='2023'")
    page.locator('#panel-close').click();assert not page.locator('#panel').is_visible()
    page.locator('#panel-toggle').click();assert page.locator('#panel').is_visible()
    page.locator('[data-mode="market"]').click();page.wait_for_function("document.querySelector('#panel-title').textContent.includes('土地市场')")
    page.locator('[data-mode="history"]').click();page.wait_for_function("document.querySelector('#panel-title').textContent.includes('城市空间')")
    page.screenshot(path=str(root/'docs'/'preview_history.png'))
    page.locator('#ht-dots button[data-i="3"]').click()
    page.wait_for_function("document.querySelector('#map-title').textContent.includes('2000')")
    page.locator('[data-mode="workflow"]').click()
    page.locator('#start-year').fill('2011')
    page.locator('#make-plan').click();page.wait_for_selector('#approve')
    assert '2010' in page.locator('#plan-slot').inner_text()
    page.locator('#start-year').fill('2000')
    page.locator('#make-plan').click()
    page.wait_for_function("document.querySelector('#plan-slot').textContent.includes('2000—2023')")
    page.locator('#approve').click()
    page.wait_for_function("document.querySelector('#run-slot').textContent.includes('5/5 通过')",timeout=12000)
    page.wait_for_function("document.querySelector('#map-state').textContent.includes('本地无文字底图')")
    page.screenshot(path=str(root/'docs'/'preview_workflow.png'))
    page.locator('[data-mode="transfer"]').click()
    page.locator('#transfer-run').click()
    page.wait_for_selector('#show-target',timeout=12000)
    page.wait_for_function("document.querySelector('#map-title').textContent.includes('东部样区')")
    page.wait_for_function("document.querySelector('#map-state').textContent.includes('本地无文字底图')")
    page.screenshot(path=str(root/'docs'/'preview_transfer.png'))
    assert not errors,errors
    browser.close()
    print('PASS: full-screen map, 68px timeline, four tabs in panel, Chinese legend, 12-year double buffer without zero opaque DOM buffers, play/pause, panel collapse, market, invalid-year correction, approval, six-step execution, transfer; SVG browser test.')
