/* Shared local import UI, mounted outside the workflow parameter form. */
function mountRentImport(form,transfer,refreshTargets){
    const box=document.createElement('details');box.className='plan';box.id='rent-import-box';
    const summary=document.createElement('summary');summary.textContent='导入数据（CSV / XLSX / GeoJSON）';box.append(summary);
    const input=document.createElement('input');input.type='file';input.multiple=true;input.accept='.csv,.xlsx,.geojson';box.append(input);
    const hint=document.createElement('p');hint.textContent='多个文件分别注册；用户数据仅限探索性分析。';box.append(hint);
    const queue=document.createElement('div');box.append(queue);form.before(box);
    const request=async(url,options)=>{const r=await fetch(url,options);const data=await r.json();if(!r.ok)throw Error(data.error||'请求失败');return data;};
    const post=(url,data)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    function element(tag,text,parent){const e=document.createElement(tag);if(text)e.textContent=text;parent.append(e);return e;}
    function field(parent,title,options,initial){const label=element('label',title,parent);const e=element(options?'select':'input','',label);if(options)for(const [v,t] of options){const o=element('option',t,e);o.value=v;}if(initial!==undefined)e.value=initial;return e;}
    async function add(file){
        const card=element('section','',queue);card.className='plan';element('strong',file.name,card);const status=element('p','正在检查…',card);
        try{
            const suffix=file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
            let p=await request('/api/rent/import/inspect?suffix='+encodeURIComponent(suffix),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
            const uploadId=p.upload_id;
            let sheet=0;let sheetField;
            if(p.sheets?.length)sheetField=field(card,'工作表',p.sheets.map(s=>[s,s]),p.sheets[0]);
            const content=element('div','',card);
            function render(){
                content.replaceChildren();status.textContent=p.record_count+' 条 · '+p.columns.length+' 个字段';
                const detail=element('details','',content);element('summary','预览前10条 / 缺失数量',detail);element('pre',JSON.stringify({columns:p.columns,preview:p.preview},null,2),detail).className='workflow-trace';
                const opts=[['','请选择'],...p.columns.map(c=>[c.name,c.name])];
                const pick=(title,aliases)=>field(content,title,opts,aliases.find(a=>p.columns.some(c=>c.name===a))||'');
                const x=pick('经度',['longitude','lon','__x','x_84']),y=pick('纬度',['latitude','lat','__y','y_84']),rent=pick('租金',['rent_month_m2','value','rent']);
                const area=pick('面积（整套租金时必填）',['area']),id=pick('样本ID（可选）',['sample_id']),district=pick('行政区（可选）',['district']);
                const label=field(content,'数据集名称',null,file.name),type=field(content,'研究对象',[['commercial','商铺'],['office','办公'],['residential','住宅'],['custom','其他租金']],'custom');
                const period=field(content,'观测时期'),source=field(content,'数据来源',null,file.name),definition=field(content,'样本定义');
                const crs=field(content,'确认原始坐标',[['','请选择'],['EPSG:4326','WGS84'],['EPSG:4490','CGCS2000']],'');
                const unit=field(content,'确认原始租金单位',[['','请选择'],['CNY/m2/month','元/㎡·月'],['CNY/m2/day','元/㎡·日'],['CNY/unit/month','元/套·月']],'');
                const days=field(content,'日租月换算天数（仅日租）');
                const drop=element('label','明确允许剔除非法记录',content);const cb=element('input','',drop);cb.type='checkbox';
                const btn=element('button','确认映射并注册',content);btn.type='button';btn.className='primary';
                btn.onclick=async()=>{if(busy)return;btn.disabled=true;try{
                    const mapping={longitude:x.value,latitude:y.value,rent:rent.value};for(const [k,e] of [['area',area],['sample_id',id],['district',district]])if(e.value)mapping[k]=e.value;
                    const metadata={label:label.value,rent_type:type.value,period:period.value,source:source.value,sample_definition:definition.value,source_crs:crs.value,unit:unit.value,days_per_month:Number(days.value),allow_drop_invalid:cb.checked,confirmed:true};
                    const result=await post('/api/rent/import/register',{upload_id:uploadId,mapping,metadata,sheet});
                    status.textContent='已注册 '+result.dataset_id+' · 有效 '+result.quality.valid_count+' / '+result.quality.input_count+' 条';content.replaceChildren();
                    if(!form.isConnected)return;
                    const oldPlan=rentPlan?.plan_id;
                    rentConfig.datasets=await request('/api/rent/datasets');rentPlan=null;$("rent-plan").replaceChildren();
                    if(oldPlan)fetch('/api/plans/reject',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan_id:oldPlan,reason:'用户注册新数据'})}).catch(()=>{});
                    if(transfer){form.elements.kind.value='dataset';refreshTargets();form.elements.target.value=result.dataset_id;form.elements.target.onchange?.();}
                    else {const select=form.elements.dataset;const selected=[...select.selectedOptions].map(o=>o.value).filter(v=>v!=='all');select.innerHTML=rentOptions([...rentDatasetOptions(),['all','三类批量执行']]);for(const o of select.options)o.selected=selected.includes(o.value)||o.value===result.dataset_id;}
                }catch(e){status.textContent=e.message;btn.disabled=false;}};
            }
            if(sheetField){sheetField.onchange=async()=>{sheetField.disabled=true;content.replaceChildren();try{sheet=sheetField.value;p=await post('/api/rent/import/preview',{upload_id:uploadId,sheet});render();}catch(e){status.textContent=e.message;}finally{sheetField.disabled=false;}};}
            render();
        }catch(e){status.textContent=e.message;}
    }
    input.onchange=async()=>{if(busy)return;input.disabled=true;try{for(const f of Array.from(input.files))await add(f);}finally{input.disabled=false;input.value='';}};
}
