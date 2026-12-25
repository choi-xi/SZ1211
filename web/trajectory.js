/* 历史建设空间重心迁移：持久动画控制器
 * 与 app.js 共享全局词法环境；仅通过 window.TrajectoryApp 写回 app.js 内部 let 状态。
 * 独立于土地利用底图图层；复用 Cesium CustomDataSource entity 与 SVG overlay 元素；
 * 三层轨迹（灰蓝细虚线参考 / 暖金实线已播放 / 亮青当前点+柔和光晕）+ 屏幕像素偏移年份标签。
 */
(function(){
"use strict";
const COLOR={
    reference:"#547184",   // 完整参考轨迹：低透明灰蓝细虚线
    played:"#E9C68D",      // 已播放轨迹：原来的暖金实线
    mover:"#6BE3E8",       // 当前移动重心：亮青实心点
    edge:"#E6F8F9",        // 浅色细边缘
    label:"#A8F3F5"        // 浮动年份标签：提亮青色，无描边避免毛边
};
const KEY_YEARS=[1980,1990,2000,2005,2023];
const PAD_RATIO=.28;       // 真实轨迹包围范围外扩 28%（20%—35%）
const BASE_MS={prepare:300,move:1000,hold:700};
const smoothstep=t=>t*t*(3-2*t);

const TC={
    active:false,playing:false,autoTrajectory:false,
    fromIdx:0,toIdx:0,progress:1,phase:"idle",phaseStart:0,
    raf:0,holdTimer:0,cid:0,viewMode:"closeup",userMoved:false,
    bounds:null,ds:null,entities:null,polys:null,svgG:null,svgEls:null,
    _records:null,_pts:null,_stableBoxes:[],reduced:false,
    _moveHandler:null,_prevMoveAction:null,_leaveHandler:null
};
const bridge=()=>window.TrajectoryApp||{};
function yearList(){return catalog?.years||[]}
function records(){
    if(!TC._records)TC._records=(researchSummary?.centroids?.records||[]).slice().sort((a,b)=>a.year-b.year);
    return TC._records;
}
function validRecords(){return records().filter(r=>Number.isFinite(Number(r.lon))&&Number.isFinite(Number(r.lat)))}
function projRecords(){
    if(!TC._pts)TC._pts=validRecords().map(r=>[Number(r.lon),Number(r.lat)]);
    return TC._pts;
}
function pointBounds(){
    const pts=projRecords();if(pts.length<2)return null;
    let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
    for(const [lon,lat] of pts){w=Math.min(w,lon);e=Math.max(e,lon);s=Math.min(s,lat);n=Math.max(n,lat)}
    const dx=Math.max((e-w)*PAD_RATIO,.0022),dy=Math.max((n-s)*PAD_RATIO,.0018);
    return [w-dx,s-dy,e+dx,n+dy];
}
function stepMs(){const k=1/(playSpeed||1);return {prepare:BASE_MS.prepare*k,move:BASE_MS.move*k,hold:BASE_MS.hold*k}}
function posAt(idx){const r=records()[idx];return r?[Number(r.lon),Number(r.lat)]:null}
function renderPos(){
    if((TC.phase==="move"||TC.phase==="commit")&&TC.fromIdx!==TC.toIdx){
        const a=posAt(TC.fromIdx),b=posAt(TC.toIdx);
        if(a&&b){
            const t=TC.phase==="commit"?1:smoothstep(Math.max(0,Math.min(1,TC.progress)));
            return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
        }
    }
    return posAt(TC.fromIdx);
}
function playedPoints(){
    const pts=projRecords().slice(0,TC.fromIdx+1),cur=renderPos();
    if(cur&&(TC.phase==="move"||TC.phase==="commit")){
        const last=pts[pts.length-1];
        if(!last||Math.abs(last[0]-cur[0])>1e-10||Math.abs(last[1]-cur[1])>1e-10)pts.push(cur);
    }
    return pts;
}
function currentLabel(){
    const rows=records();
    if(TC.phase==="prepare"||TC.phase==="move"){
        const a=rows[TC.fromIdx],b=rows[TC.toIdx];
        if(a&&b)return `${a.year}—${b.year} · 迁移中`;
    }
    // 关键年份静止时由节点标签标注；非关键年份用亮青浮动标签标当前年份，避免重复
    const y=Number(rows[TC.fromIdx]?.year);
    return KEY_YEARS.includes(y)?"":String(rows[TC.fromIdx]?.year??"");
}
function cesiumReadyObj(){return (typeof Cesium!=="undefined"&&viewer)?{Cesium,v:viewer}:null}
function cart(lon,lat){return Cesium.Cartesian3.fromDegrees(lon,lat)}
function lineCart(lon,lat){return Cesium.Cartesian3.fromDegrees(lon,lat,25)} // 略高于地面，避免贴地线在无底图/特定视角被深度遮挡
function svgScale(){
    if(!svgView)return 1;
    const box=svgView.svg.viewBox.baseVal,w=svgView.svg.clientWidth||box.width;
    return (box.width||1)/(w||1);
}
function svgScreenPoint(px,py){
    if(!svgView)return null;
    const ctm=svgView.svg.getScreenCTM();if(!ctm)return null;
    const p=new DOMPoint(px,py).matrixTransform(ctm);
    return {x:p.x,y:p.y};
}
function cesiumScreenPoint(lon,lat){
    const c=cesiumReadyObj();if(!c)return null;
    const p=c.v.scene.cartesianToCanvasCoordinates(cart(lon,lat));
    if(!p)return null;
    const r=c.v.canvas.getBoundingClientRect();
    return {x:p.x+r.left,y:p.y+r.top};
}
function overlap(a,b){return Math.abs(a.x-b.x)<(a.w+b.w)/2&&Math.abs(a.y-b.y)<(a.h+b.h)/2}

/* ---------- 持久图层：仅进入/退出专题时创建与销毁 ---------- */
function ensureCesium(){
    const c=cesiumReadyObj();if(!c||TC.ds)return;
    const {Cesium,v}=c,ds=new Cesium.CustomDataSource("trajectory-controller");
    const refColor=Cesium.Color.fromCssColorString(COLOR.reference);
    const playedColor=Cesium.Color.fromCssColorString(COLOR.played);
    const moverColor=Cesium.Color.fromCssColorString(COLOR.mover);
    const edgeColor=Cesium.Color.fromCssColorString(COLOR.edge);
    const first=cart(...(renderPos()||projRecords()[0]||[114.03,22.65]));
    // 折线使用 PolylineCollection 直接同步更新 positions，避免 on-demand 渲染下
    // Entity/PolylineGeometryUpdater 异步重建导致迁移中暖金线滞后或不显示
    const polys=new Cesium.PolylineCollection();
    v.scene.primitives.add(polys);
    TC.polys=polys;
    const E={};
    E.polyRef=polys.add({positions:projRecords().map(([lon,lat])=>lineCart(lon,lat)),width:1.3,
        material:Cesium.Material.fromType("PolylineDash",{color:refColor.withAlpha(.55),dashLength:7})});
    E.polyPlayed=polys.add({positions:[lineCart(...(renderPos()||projRecords()[0]||[114.03,22.65]))],width:3.0,
        material:Cesium.Material.fromType("Color",{color:playedColor.withAlpha(.94)})});
    E.halo=ds.entities.add({position:first,point:{pixelSize:22,color:moverColor.withAlpha(.18),outline:false,disableDepthTestDistance:Number.POSITIVE_INFINITY}});
    E.mover=ds.entities.add({position:first,point:{pixelSize:10,color:moverColor,outlineColor:edgeColor,outlineWidth:1.5,disableDepthTestDistance:Number.POSITIVE_INFINITY}});
    E.yearLabel=ds.entities.add({position:first,label:{
        text:"",font:'600 13px "Microsoft YaHei",sans-serif',fillColor:Cesium.Color.fromCssColorString(COLOR.label),
        style:Cesium.LabelStyle.FILL,
        horizontalOrigin:Cesium.HorizontalOrigin.LEFT,verticalOrigin:Cesium.VerticalOrigin.BOTTOM,
        pixelOffset:new Cesium.Cartesian2(12,-13),disableDepthTestDistance:Number.POSITIVE_INFINITY
    }});
    E.refNodes=validRecords().map(r=>ds.entities.add({
        position:cart(Number(r.lon),Number(r.lat)),
        point:{pixelSize:4.5,color:refColor.withAlpha(.75),outlineColor:edgeColor.withAlpha(.45),outlineWidth:.8,disableDepthTestDistance:Number.POSITIVE_INFINITY},
        properties:{trajYear:r.year,trajInfo:`${r.year}年 · ${Number(r.lon).toFixed(5)}, ${Number(r.lat).toFixed(5)} · 较上期 ${r.step_km==null?"—":Number(r.step_km).toFixed(3)+" km"}`}
    }));
    E.keyLabels={};
    for(const y of KEY_YEARS)E.keyLabels[y]=ds.entities.add({position:first,show:false,label:{
        text:String(y),font:'600 11px "Microsoft YaHei",sans-serif',fillColor:playedColor,
        style:Cesium.LabelStyle.FILL,
        horizontalOrigin:Cesium.HorizontalOrigin.CENTER,verticalOrigin:Cesium.VerticalOrigin.BOTTOM,
        pixelOffset:new Cesium.Cartesian2(0,-8),disableDepthTestDistance:Number.POSITIVE_INFINITY
    }});
    v.dataSources.add(ds);
    TC.ds=ds;TC.entities=E;
    TC._moveHandler=movement=>{
        if(!TC.active)return;
        const picked=v.scene.pick(movement.endPosition)?.id;
        const info=picked?.properties?.trajInfo?.getValue?.(v.clock.currentTime);
        const tip=$("commercial-point-tooltip");
        if(tip&&info&&$("commercial-point-popup").hidden){
            tip.textContent=info;tip.hidden=false;positionCommercialPoint(tip,movement.endPosition.x,movement.endPosition.y);
        }else if(tip&&tip.hidden===false){tip.hidden=true}
    };
    // setInputAction 会覆盖同一事件类型的既有 handler；先保存，退出专题时恢复。
    const moveType=Cesium.ScreenSpaceEventType.MOUSE_MOVE;
    TC._prevMoveAction=v.screenSpaceEventHandler.getInputAction(moveType)||null;
    v.screenSpaceEventHandler.setInputAction(TC._moveHandler,moveType);
}
function ensureSvg(){
    if(!svgView||TC.svgG)return;
    const svg=svgView.svg;
    const add=(name,attrs,parent)=>{
        const el=document.createElementNS("http://www.w3.org/2000/svg",name);
        for(const [k,v] of Object.entries(attrs||{}))el.setAttribute(k,v);
        (parent||TC.svgG).appendChild(el);return el;
    };
    let g=svg.querySelector("#traj-svg-overlay");
    if(g)g.replaceChildren();
    else g=document.createElementNS("http://www.w3.org/2000/svg","g");
    g.setAttribute("id","traj-svg-overlay");
    if(!g.parentNode)svg.appendChild(g);
    TC.svgG=g;
    const E={};
    E.reference=add("path",{fill:"none",stroke:COLOR.reference,"stroke-opacity":".55","stroke-width":"1.3","stroke-dasharray":"5 5","vector-effect":"non-scaling-stroke"});
    E.played=add("path",{fill:"none",stroke:COLOR.played,"stroke-opacity":".95","stroke-width":"3","vector-effect":"non-scaling-stroke","stroke-linecap":"round","stroke-linejoin":"round"});
    E.refNodes=validRecords().map(r=>{
        const [x,y]=project([Number(r.lon),Number(r.lat)]);
        const node=add("circle",{cx:x,cy:y,r:4,fill:COLOR.reference,"fill-opacity":".8",stroke:COLOR.edge,"stroke-opacity":".5","stroke-width":1,"vector-effect":"non-scaling-stroke"});
        const t=add("title",{},node);
        t.textContent=`${r.year}年 · ${Number(r.lon).toFixed(5)}, ${Number(r.lat).toFixed(5)} · 较上期 ${r.step_km==null?"—":Number(r.step_km).toFixed(3)} km`;
        return node;
    });
    E.moverWrap=add("g",{class:"traj-mover-wrap"});
    E.halo=add("circle",{class:"traj-halo",cx:0,cy:0,r:11,fill:COLOR.mover,"fill-opacity":".18",stroke:"none"},E.moverWrap);
    E.mover=add("circle",{cx:0,cy:0,r:5,fill:COLOR.mover,stroke:COLOR.edge,"stroke-width":1.5,"vector-effect":"non-scaling-stroke"},E.moverWrap);
    E.yearLabel=add("text",{fill:COLOR.label,"font-weight":600,"font-family":'"Microsoft YaHei",sans-serif'});
    E.keyLabels={};
    for(const y of KEY_YEARS)E.keyLabels[y]=add("text",{fill:COLOR.played,"font-weight":600,"text-anchor":"middle","font-family":'"Microsoft YaHei",sans-serif',display:"none"});
    TC.svgEls=E;
    TC._leaveHandler=()=>{const tip=$("commercial-point-tooltip");if(tip)tip.hidden=true};
    svgView.svg.addEventListener("pointerleave",TC._leaveHandler);
}
function clearLayers(){
    const c=cesiumReadyObj();
    if(c){
        // Cesium 1.147: removeInputAction(type, modifier)，第二参数是修饰键而非 handler。
        // 不传第二参数删除 MOUSE_MOVE，再恢复进入专题前保存的 handler，避免其它模块失去鼠标交互。
        const handler=c.v.screenSpaceEventHandler,moveType=c.Cesium.ScreenSpaceEventType.MOUSE_MOVE;
        if(TC._moveHandler||TC._prevMoveAction){
            handler?.removeInputAction(moveType);
            if(TC._prevMoveAction)handler?.setInputAction(TC._prevMoveAction,moveType);
        }
        c.v.camera?.cancelFlight();
    }
    if(TC.ds&&c)c.v.dataSources.remove(TC.ds,true);
    if(TC.polys&&c){c.v.scene.primitives.remove(TC.polys);TC.polys=null}
    if(TC.svgG){
        TC.svgG.remove();
        if(svgView&&TC._leaveHandler)svgView.svg.removeEventListener("pointerleave",TC._leaveHandler);
    }
    const tip=$("commercial-point-tooltip");if(tip)tip.hidden=true;
    TC.ds=null;TC.entities=null;TC.polys=null;TC.svgG=null;TC.svgEls=null;
    TC._moveHandler=null;TC._prevMoveAction=null;TC._leaveHandler=null;TC._stableBoxes=[];
}
function ensureLayers(){ensureCesium();ensureSvg()}

/* ---------- 视觉更新：只改属性，不重建元素 ---------- */
function draw(){
    if(!TC.active)return;
    ensureLayers();
    const rows=records(),pts=projRecords(),cur=renderPos(),played=playedPoints();
    const refD=pts.map((p,i)=>`${i?"L":"M"}${project(p).map(v=>v.toFixed(1)).join(" ")}`).join(" ");
    const playedD=played.map((p,i)=>`${i?"L":"M"}${project(p).map(v=>v.toFixed(1)).join(" ")}`).join(" ");
    const label=currentLabel(),k=svgScale(),maxYear=Number(rows[TC.fromIdx]?.year);
    // 已走过年份的关键标签使用固定锚点碰撞集合，不随移动点或 phase 变化，避免动画中一闪一闪
    TC._stableBoxes=[];
    const curScreen=cur?(cesiumScreenPoint(cur[0],cur[1])||svgScreenPoint(...project(cur))):null;
    const floatBox=curScreen&&label?{x:curScreen.x+12+label.length*3.5,y:curScreen.y-20,w:Math.max(34,label.length*7.5),h:18}:null;
    let floatLeft=!!(floatBox&&TC._stableBoxes.some(b=>overlap(b,floatBox)));
    const c=cesiumReadyObj();
    if(c&&TC.entities){
        const {Cesium,v}=c,E=TC.entities;
        const curCart=cart(cur?.[0]??114.03,cur?.[1]??22.65);
        E.polyPlayed.positions=played.map(([lon,lat])=>lineCart(lon,lat));
        E.mover.position=new Cesium.ConstantPositionProperty(curCart);
        E.halo.position=new Cesium.ConstantPositionProperty(curCart);
        E.yearLabel.position=new Cesium.ConstantPositionProperty(curCart);
        E.yearLabel.label.text=new Cesium.ConstantProperty(label);
        for(const y of KEY_YEARS){
            const r=rows.find(x=>Number(x.year)===y),el=E.keyLabels[y];
            if(!r||Number(y)>maxYear){el.show=false;continue}
            const box=(()=>{const s=cesiumScreenPoint(Number(r.lon),Number(r.lat));return s?{x:s.x,y:s.y-14,w:34,h:16}:null})();
            if(!box||TC._stableBoxes.some(b=>overlap(b,box))){el.show=false;continue}
            TC._stableBoxes.push(box);
            el.show=true;el.position=new Cesium.ConstantPositionProperty(cart(Number(r.lon),Number(r.lat)));
        }
        floatLeft=!!(floatBox&&TC._stableBoxes.some(b=>overlap(b,floatBox)));
        E.yearLabel.label.horizontalOrigin=floatLeft?Cesium.HorizontalOrigin.RIGHT:Cesium.HorizontalOrigin.LEFT;
        E.yearLabel.label.pixelOffset=new Cesium.Cartesian2(floatLeft?-12:12,-13);
        v.scene.requestRender();
    }
    if(TC.svgEls){
        const E=TC.svgEls;
        E.reference.setAttribute("d",refD);
        E.played.setAttribute("d",playedD);
        E.refNodes.forEach(node=>node.setAttribute("r",(4*k).toFixed(2)));
        for(const y of KEY_YEARS){
            const r=rows.find(x=>Number(x.year)===y),el=E.keyLabels[y];
            if(!r||Number(y)>maxYear){el.setAttribute("display","none");continue}
            const s=svgScreenPoint(...project([Number(r.lon),Number(r.lat)]));
            const box=s?{x:s.x,y:s.y-14,w:34,h:16}:null;
            if(!box||TC._stableBoxes.some(b=>overlap(b,box))){el.setAttribute("display","none");continue}
            TC._stableBoxes.push(box);
            const [x,yy]=project([Number(r.lon),Number(r.lat)]);
            el.setAttribute("x",x.toFixed(1));el.setAttribute("y",(yy-8*k).toFixed(1));
            el.setAttribute("font-size",(11*k).toFixed(2));
            el.setAttribute("display","");el.textContent=String(y);
        }
        if(cur){
            const [mx,my]=project(cur);
            const left=!!(floatBox&&TC._stableBoxes.some(b=>overlap(b,floatBox)));
            E.moverWrap.setAttribute("transform",`translate(${mx.toFixed(1)} ${my.toFixed(1)})`);
            E.halo.setAttribute("r",(11*k).toFixed(2));
            E.mover.setAttribute("r",(5*k).toFixed(2));
            E.yearLabel.setAttribute("x",(mx+(left?-12:12)*k).toFixed(1));
            E.yearLabel.setAttribute("y",(my-13*k).toFixed(1));
            E.yearLabel.setAttribute("text-anchor",left?"end":"start");
            E.yearLabel.setAttribute("font-size",(13*k).toFixed(2));
            E.yearLabel.textContent=label;
        }
    }
    if(c&&TC.entities)TC.entities.halo.point.pixelSize=new c.Cesium.ConstantProperty(22+3*Math.sin(performance.now()/680));
    const noteEl=$("traj-motion-note");
    if(noteEl){
        if((TC.phase==="prepare"||TC.phase==="move")&&rows[TC.fromIdx]&&rows[TC.toIdx]){
            noteEl.hidden=false;
            noteEl.textContent=`迁移中：${rows[TC.fromIdx].year} → ${rows[TC.toIdx].year} · 年份与统计值暂保持 ${rows[TC.fromIdx].year} 年观测期`;
        }else noteEl.hidden=true;
    }
}

/* ---------- 相机：重心特写 / 全市视图，播放中保持稳定 ---------- */
function applyView(mode,force){
    TC.viewMode=mode;
    if(TC.userMoved&&!force)return;
    TC.bounds=TC.bounds||pointBounds();
    const c=cesiumReadyObj();
    if(c&&c.v&&TC.bounds){
        let dest=null,orientation=null;
        if(mode==="closeup"){
            const v=safeViewport(),[w,s,e,n]=TC.bounds,lat=(s+n)/2,lon=(w+e)/2;
            const perLat=111132,perLon=111320*Math.cos(lat*Math.PI/180);
            const fovy=c.v.camera.frustum.fovy||Math.PI/3,tanY=Math.tan(fovy/2),tanX=tanY*v.W/v.H;
            const width=(e-w)*perLon,height=(n-s)*perLat;
            const altitude=1.08*Math.max(width/(2*tanX*(v.right-v.left)/v.W),height/(2*tanY*(v.bottom-v.top)/v.H));
            const mpp=2*altitude*tanY/v.H;
            const cameraLon=lon-(v.cx-v.W/2)*mpp/perLon,cameraLat=lat+(v.cy-v.H/2)*mpp/perLat;
            dest=c.Cesium.Cartesian3.fromDegrees(cameraLon,cameraLat,altitude);
            orientation={heading:0,pitch:-Math.PI/2,roll:0};
        }else{
            const v=topView();if(v){dest=v.destination;orientation=v.orientation}
        }
        if(dest){
            c.v.camera.cancelFlight();
            c.v.camera.flyTo({destination:dest,orientation,duration:force?.7:.55,complete:()=>{c.v.scene.requestRender();scheduleRentClusters?.(true)}});
            bridge().setCameraInit?.();
        }
    }
    if(svgView&&TC.bounds){
        if(mode==="closeup"){
            const v=safeViewport(),[w,s,e,n]=TC.bounds;
            const [x0,y0]=project([w,n]),[x1,y1]=project([e,s]);
            const ppu=Math.min((v.right-v.left)/(x1-x0||1),(v.bottom-v.top)/(y1-y0||1));
            const cx=(x0+x1)/2,cy=(y0+y1)/2;
            svgView.svg.setAttribute("viewBox",`${(cx-v.cx/ppu).toFixed(1)} ${(cy-v.cy/ppu).toFixed(1)} ${(v.W/ppu).toFixed(1)} ${(v.H/ppu).toFixed(1)}`);
        }else fitFallback();
        sizeCommercialSvgPoints?.();
    }
    draw();
}

/* ---------- 动画状态机 ---------- */
function cancelTimers(){if(TC.raf){cancelAnimationFrame(TC.raf);TC.raf=0}if(TC.holdTimer){clearTimeout(TC.holdTimer);TC.holdTimer=0}}
function toIndex(year){const rows=records();let best=0;for(let i=0;i<rows.length;i++){if(Number(rows[i].year)<=Number(year))best=i;else break}return best}
function setButton(){setPlayButton(TC.playing);bridge().setPlaying?.(TC.playing)}
function commitTarget(cid){
    return (async()=>{
        if(cid!==TC.cid||!TC.playing||!TC.active)return;
        const y=yearList()[TC.toIdx];
        // 重心迁移专题只显示市域边界与区界，不逐年切换土地利用栅格底图
        if(cid!==TC.cid||!TC.playing||!TC.active)return;
        TC.fromIdx=TC.toIdx;TC.progress=1;TC.phase="hold";TC.phaseStart=performance.now();
        bridge().setIdx?.(TC.toIdx);
        bridge().syncYear?.(y);
        draw();
        const ms=stepMs();
        TC.holdTimer=setTimeout(()=>{
            TC.holdTimer=0;
            if(cid!==TC.cid||!TC.playing)return;
            if(TC.toIdx>=records().length-1){TC.playing=false;TC.autoTrajectory=false;setButton();draw();return}
            startStep(TC.toIdx,TC.toIdx+1,cid);
        },TC.reduced?Math.min(300,ms.hold):ms.hold);
    })();
}
function tick(now){
    if(!TC.active||!TC.playing)return;
    const cid=TC.cid,ms=stepMs(),elapsed=now-TC.phaseStart;
    if(TC.phase==="prepare"){
        draw();
        if(TC.reduced||elapsed>=ms.prepare){TC.phase="move";TC.phaseStart=now;draw()}
    }else if(TC.phase==="move"){
        TC.progress=TC.reduced?1:Math.min(1,elapsed/ms.move);
        draw();
        if(TC.progress>=1){TC.phase="commit";draw();commitTarget(cid);return}
    }else if(TC.phase==="hold"){draw();return}
    TC.raf=requestAnimationFrame(tick);
}
function startStep(from,to,cid){
    if(cid!==TC.cid)return;
    cancelTimers();
    TC.fromIdx=from;TC.toIdx=to;TC.progress=0;TC.phase="prepare";TC.phaseStart=performance.now();
    draw();
    TC.raf=requestAnimationFrame(tick);
}
function play(autoTrajectory=false){
    if(!TC.active)return;
    TC.cid++;cancelTimers();
    TC.playing=true;TC.autoTrajectory=!!autoTrajectory;setButton();
    updateTicker(yearList()[TC.fromIdx]);
    if(TC.fromIdx>=records().length-1){jumpTo(0)}
    if(TC.fromIdx>=records().length-1)return;
    startStep(TC.fromIdx,TC.fromIdx+1,TC.cid);
}
function pause(){
    TC.playing=false;TC.autoTrajectory=false;setButton();
    cancelTimers();
    if(TC.phase==="commit"){TC.phase="move";TC.progress=1}
    draw();
}
function resume(){
    if(!TC.active||TC.playing)return;
    TC.playing=true;setButton();
    const ms=stepMs();
    if(TC.phase==="hold"){
        const remain=Math.max(150,ms.hold-(performance.now()-TC.phaseStart));
        TC.holdTimer=setTimeout(()=>{
            TC.holdTimer=0;if(!TC.playing)return;
            if(TC.toIdx>=records().length-1){TC.playing=false;setButton();return}
            startStep(TC.toIdx,TC.toIdx+1,TC.cid);
        },remain);
    }else if(TC.phase==="prepare"||TC.phase==="move"){
        TC.phaseStart=performance.now()-((TC.phase==="prepare"?ms.prepare:ms.move)*TC.progress);
        TC.raf=requestAnimationFrame(tick);
    }else play(TC.autoTrajectory);
}
function jumpTo(i){
    const n=records().length;if(!n)return;
    TC.cid++;cancelTimers();
    TC.fromIdx=Math.max(0,Math.min(n-1,i));TC.toIdx=TC.fromIdx;
    TC.progress=1;TC.phase="idle";
    draw();
}
function enter(){
    if(!TC.active){
        TC.active=true;
        TC.reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
        TC.bounds=pointBounds();TC.userMoved=false;TC.viewMode="closeup";
        TC.fromIdx=toIndex(catalog?.years?.[idx]??records()[0]?.year);
        TC.toIdx=TC.fromIdx;TC.progress=1;TC.phase="idle";
        ensureLayers();applyView("closeup",true);
    }else ensureLayers();
    draw();
}
function teardown(){
    if(!TC.active&&!TC.ds&&!TC.svgG)return;
    TC.cid++;
    TC.playing=false;TC.autoTrajectory=false;TC.active=false;
    cancelTimers();clearLayers();
    TC.fromIdx=0;TC.toIdx=0;TC.progress=1;TC.phase="idle";
    TC.bounds=null;TC.userMoved=false;setButton();
}
function setView(mode){
    if(!TC.active)return;
    TC.userMoved=false;applyView(mode,true);
    const b=$("traj-view-buttons");
    if(b)b.querySelectorAll("button").forEach(x=>x.classList.toggle("active",x.dataset.trajView===mode));
}
function state(){return {active:TC.active,playing:TC.playing,phase:TC.phase,progress:TC.progress,
    fromIdx:TC.fromIdx,toIdx:TC.toIdx,viewMode:TC.viewMode,userMoved:TC.userMoved,
    dsCount:TC.ds?1:0,svgExists:!!TC.svgG,raf:!!TC.raf,holdTimer:!!TC.holdTimer,keyLabels:TC._stableBoxes.length}}

window.TrajectoryController={enter,teardown,play,pause,resume,jumpTo,setView,
    polylineState:function(){
        if(!TC.polys||!TC.entities)return null;
        const P=TC.entities.polyPlayed,R=TC.entities.polyRef;
        return {count:TC.polys.length,playedN:P?.positions?.length||0,refN:R?.positions?.length||0,
            playedWidth:P?.width,playedColor:P?.material?.uniforms?.color?.toCssColorString?.()};
    },
    markUserMoved:function(){if(TC.active)TC.userMoved=true},
    syncFromApp:function(y){
        if(!TC.active)enter();
        const i=toIndex(y);
        if(TC.phase==="idle"||TC.phase==="hold"){TC.fromIdx=i;TC.toIdx=i;draw()}
    },
    state,draw,COLOR,KEY_YEARS};
})();
