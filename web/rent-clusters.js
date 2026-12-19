// A screen bin holds original observations. No aggregation is written back to the research layers.
const rentColors=["#4285D4","#39B8C3","#EBC969","#EF925F","#DB4B7C"];
const rentSizes=[14,18,22,26,30,34,38];
const rentGlow=6,rentGap=3,rentInterval=95;
// 只有当原始点位在当前视图下几乎互不重叠时才解除网格、显示原点位。
// 用"投影后有邻居的点占比"判断；进入/退出用不同阈值形成滞回，避免临界缩放抖动。
const rentSparseEnter=.03,rentSparseExit=.09,rentOverlapCell=10;
// 样本数不超过该值的簇不聚合，拆回原点位显示（与图例最小圆球 5 保持一致）。
const rentMinCluster=4;
const rentDiameter=count=>{
    if(count===1)return 5;
    const target=10+2.1*Math.sqrt(count);
    return rentSizes.reduce((best,size)=>Math.abs(size-target)<Math.abs(best-target)?size:best);
};
const rentClass=(value,breaks)=>{
    const index=breaks.findIndex(limit=>value<limit);
    return index<0?breaks.length:index;
};
function rentBins(samples,projectPoint,viewport,breaks,range){
    const cells=new Map();
    let visibleCount=0;
    for(const sample of samples){
        const pixel=projectPoint(sample);
        if(!pixel)continue;
        const {x,y}=pixel;
        if(x<viewport.left||x>=viewport.right||y<viewport.top||y>=viewport.bottom)continue;
        visibleCount++;
        const key=range?Math.floor(x/range)+":"+Math.floor(y/range):sample.location;
        let bin=cells.get(key);
        if(!bin){
            bin={samples:[],points:[],count:0,x:0,y:0,sum:0,left:x,right:x,top:y,bottom:y};
            cells.set(key,bin);
        }
        bin.x+=x;bin.y+=y;bin.sum+=sample.value;bin.samples.push(sample);bin.points.push({x,y});bin.count++;
        bin.left=Math.min(bin.left,x);bin.right=Math.max(bin.right,x);
        bin.top=Math.min(bin.top,y);bin.bottom=Math.max(bin.bottom,y);
    }
    const groups=[...cells.values()];
    for(const bin of groups){bin.x/=bin.count;bin.y/=bin.count}
    const compact=range?mergeRentCollisions(groups,range):groups;
    // 小簇（≤4）不聚合：拆回各自原点位，保留其原始像素坐标与租金值。
    const display=[];
    for(const bin of compact){
        if(range&&bin.count>1&&bin.count<=rentMinCluster){
            for(let i=0;i<bin.samples.length;i++){
                const sample=bin.samples[i];
                display.push({samples:[sample],ids:[sample.id],count:1,x:bin.points[i].x,y:bin.points[i].y,
                    sum:sample.value,meanRent:sample.value,minRent:sample.value,maxRent:sample.value,
                    levels:Array.from({length:breaks.length+1},(_,k)=>k===rentClass(sample.value,breaks)?1:0),
                    diameter:5,level:rentClass(sample.value,breaks)});
            }
            continue;
        }
        const meanRent=bin.sum/bin.count,levels=Array(breaks.length+1).fill(0);
        let minRent=Infinity,maxRent=-Infinity;
        for(const sample of bin.samples){
            levels[rentClass(sample.value,breaks)]++;
            minRent=Math.min(minRent,sample.value);maxRent=Math.max(maxRent,sample.value);
        }
        display.push({...bin,meanRent,minRent,maxRent,levels,ids:bin.samples.map(s=>s.id),
            diameter:range?rentDiameter(bin.count):5,
            level:rentClass(range?meanRent:bin.samples[0].value,breaks)});
    }
    return {visibleCount,groups:display};
}
function mergeRentCollisions(groups,range){
    // Index centres by the largest possible collision distance.
    const size=rentSizes.at(-1)+rentGap,index=new Map(),maxSpan=range*2.4;
    const key=bin=>Math.floor(bin.x/size)+":"+Math.floor(bin.y/size);
    function add(bin){
        const cell=key(bin);
        if(!index.has(cell))index.set(cell,new Set());
        index.get(cell).add(bin);
    }
    for(const bin of groups)add(bin);
    groups.sort((a,b)=>b.count-a.count);
    for(const bin of groups){
        if(bin.removed)continue;
        for(;;){
            let closest=null,nearest=Infinity;
            const ix=Math.floor(bin.x/size),iy=Math.floor(bin.y/size);
            for(let i=ix-1;i<=ix+1;i++)for(let j=iy-1;j<=iy+1;j++){
                for(const other of index.get(i+":"+j)||[]){
                    if(other===bin||other.removed)continue;
                    const span=Math.max(Math.max(bin.right,other.right)-Math.min(bin.left,other.left),
                        Math.max(bin.bottom,other.bottom)-Math.min(bin.top,other.top));
                    if(span>maxSpan)continue;
                    const distance=Math.hypot(bin.x-other.x,bin.y-other.y);
                    const separation=(rentDiameter(bin.count)+rentDiameter(other.count))/2+rentGap;
                    if(distance<separation&&distance<nearest){closest=other;nearest=distance}
                }
            }
            if(!closest)break;
            index.get(key(bin)).delete(bin);index.get(key(closest)).delete(closest);
            const total=bin.count+closest.count;
            bin.x=(bin.x*bin.count+closest.x*closest.count)/total;
            bin.y=(bin.y*bin.count+closest.y*closest.count)/total;
            bin.sum+=closest.sum;bin.count=total;
            for(const sample of closest.samples)bin.samples.push(sample);
            for(const point of closest.points)bin.points.push(point);
            bin.left=Math.min(bin.left,closest.left);bin.right=Math.max(bin.right,closest.right);
            bin.top=Math.min(bin.top,closest.top);bin.bottom=Math.max(bin.bottom,closest.bottom);
            closest.removed=true;add(bin);
        }
    }
    return groups.filter(bin=>!bin.removed);
}
const rentTextures=new Map(),rentPrepared=new WeakMap(),rentCesiumColors=new Map();
function rentTexture(color,diameter,hover=false){
    const dpr=Math.max(1,Math.min(3,Math.round(devicePixelRatio)));
    const key=[color,diameter,hover,dpr].join("/");
    if(rentTextures.has(key))return rentTextures.get(key);
    const size=diameter+2*rentGlow,r=diameter/2,c=size/2;
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=size*dpr;
    const ctx=canvas.getContext("2d");
    ctx.scale(dpr,dpr);
    const rgba=alpha=>"rgba("+[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)).join(",")+","+alpha+")";
    const halo=ctx.createRadialGradient(c,c,r*.8,c,c,r+rentGlow);
    halo.addColorStop(0,rgba(hover?.34:.24));halo.addColorStop(1,rgba(0));
    ctx.fillStyle=halo;ctx.fillRect(0,0,size,size);
    // 高光以圆心为中心，避免数字在视觉上偏离圆心。
    const face=ctx.createRadialGradient(c,c,r*.1,c,c,r);
    const brighter=[1,3,5].map(i=>Math.round(parseInt(color.slice(i,i+2),16)*.94+255*.06));
    face.addColorStop(0,"rgb("+brighter.join(",")+")");
    face.addColorStop(1,color);
    ctx.globalAlpha=.95;ctx.fillStyle=face;ctx.beginPath();ctx.arc(c,c,r,0,Math.PI*2);ctx.fill();
    ctx.lineWidth=.6;ctx.strokeStyle="rgba(230,239,247,.26)";ctx.stroke();
    if(rentTextures.size>=252)rentTextures.delete(rentTextures.keys().next().value);
    const texture={key,canvas,size};
    rentTextures.set(key,texture);
    return texture;
}
function rentInk(color){
    const linear=[1,3,5].map(i=>{
        const c=parseInt(color.slice(i,i+2),16)/255;
        return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
    });
    const brightness=linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
    return brightness>.225?"#101F30":"#FFFFFF";
}
function rentCesiumColor(color){
    if(!rentCesiumColors.has(color))rentCesiumColors.set(color,Cesium.Color.fromCssColorString(color));
    return rentCesiumColors.get(color);
}
let rentClusterView=null,rentClusterTimer=null,rentRenderer=null,rentHovered=null,rentShowLabels=false;
// 切换聚类圆球上的数字显隐；清掉视图缓存以强制重绘。
function toggleRentLabels(){
    rentShowLabels=!rentShowLabels;
    if(rentClusterView){rentClusterView.sceneKey="";refreshRentClusters()}
    return rentShowLabels;
}
function stopRentClusters(){
    clearTimeout(rentClusterTimer);rentClusterTimer=null;rentClusterView=null;
    if(rentRenderer){
        for(const collection of rentRenderer.collections)collection.show=false;
        if(viewer&&!viewer.isDestroyed()&&rentRenderer.scene===viewer.scene){
            viewer.scene.msaaSamples=rentRenderer.msaaSamples;
            viewer.scene.requestRender();
        }
    }
    if(rentHovered)setRentHover(null);
    $("rent-clusters").replaceChildren();
    $("rent-cluster-list").hidden=true;$("rent-cluster-list").replaceChildren();
}
function showRentClusters(fc,breaks,colors){
    stopRentClusters();
    let prepared=rentPrepared.get(fc);
    if(!prepared){
        const samples=fc.features.flatMap((feature,i)=>{
            const props=feature.properties,coordinates=feature.geometry.coordinates;
            if(feature.geometry.type!=="Point"||!props||typeof props.value!=="number"||!Number.isFinite(props.value)||props.value<0)return [];
            return [{id:feature.id??i+1,value:props.value,coordinates,props,location:coordinates.slice(0,2).join(",")}];
        });
        const values=samples.map(s=>s.value).sort((a,b)=>a-b),mid=Math.floor(values.length/2);
        const median=values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
        prepared={samples,median};rentPrepared.set(fc,prepared);
    }
    rentClusterView={...prepared,breaks,colors,sceneKey:"",raw:false};
    const totalField=$("rent-total"),medianField=$("rent-median");
    if(totalField)totalField.textContent=num(prepared.samples.length);
    if(medianField)medianField.textContent=prepared.samples.length?num(prepared.median,2):"—";
    refreshRentClusters();
}
function scheduleRentClusters(final=false){
    if(!rentClusterView)return;
    if(final){clearTimeout(rentClusterTimer);rentClusterTimer=null;refreshRentClusters();return}
    if(rentClusterTimer!==null)return;
    rentClusterTimer=setTimeout(()=>{rentClusterTimer=null;refreshRentClusters()},rentInterval);
}
function rentHomeHeight(){
    const home=topView();
    return home?Cesium.Cartographic.fromCartesian(home.destination).height:viewer.camera.positionCartographic.height;
}
// 统计当前视图下"原点位"彼此重叠的比例。同一坐标的样本视作一个点位（网格模式下本就合并为一点）。
// 用网格哈希做近邻查询，返回有邻居落在 rentOverlapCell 像素内的点位占比：越放大越接近 0。
function rentOverlapRatio(samples,projectPoint,viewport){
    const seen=new Set(),points=[],cell=rentOverlapCell,grid=new Map();
    const cellKey=(x,y)=>Math.floor(x/cell)+":"+Math.floor(y/cell);
    for(const sample of samples){
        if(seen.has(sample.location))continue;
        const pixel=projectPoint(sample);
        if(!pixel)continue;
        const {x,y}=pixel;
        if(x<viewport.left||x>=viewport.right||y<viewport.top||y>=viewport.bottom)continue;
        seen.add(sample.location);
        points.push({x,y});
        const key=cellKey(x,y);
        let bucket=grid.get(key);
        if(!bucket)grid.set(key,bucket=[]);
        bucket.push({x,y});
    }
    if(points.length<2)return 0;
    let overlapped=0;
    for(const p of points){
        const cx=Math.floor(p.x/cell),cy=Math.floor(p.y/cell);
        let near=false;
        for(let i=cx-1;i<=cx+1&&!near;i++)for(let j=cy-1;j<=cy+1&&!near;j++){
            for(const q of grid.get(i+":"+j)||[]){
                if(q===p)continue;
                if(Math.hypot(q.x-p.x,q.y-p.y)<cell){near=true;break}
            }
        }
        if(near)overlapped++;
    }
    return overlapped/points.length;
}
function refreshRentClusters(){
    const view=rentClusterView;
    if(!view)return;
    const globe=cesiumReady&&$("fallback").hidden;
    const viewport=safeViewport(),overlay=$("rent-clusters");
    const {left,top}=overlay.getBoundingClientRect();
    let projectPoint,ratio,key;
    if(globe){
        const camera=viewer.camera;
        key=[...Cesium.Matrix4.toArray(camera.viewMatrix),viewport.W,viewport.H,viewport.right,viewport.bottom].join(",");
        if(view.sceneKey===key)return;
        const boundsKey=[viewport.W,viewport.H,viewport.right,viewport.bottom].join("/");
        if(view.cameraBounds!==boundsKey){view.cameraBounds=boundsKey;view.homeHeight=rentHomeHeight()}
        ratio=camera.positionCartographic.height/view.homeHeight;
        const matrix=Cesium.Matrix4.multiply(camera.frustum.projectionMatrix,camera.viewMatrix,new Cesium.Matrix4());
        const occluder=new Cesium.EllipsoidalOccluder(viewer.scene.globe.ellipsoid,camera.positionWC);
        const pixel={x:0,y:0};
        projectPoint=sample=>{
            sample.world??=Cesium.Cartesian3.fromDegrees(...sample.coordinates.slice(0,2));
            const {x,y,z}=sample.world;
            const w=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
            if(w<=0||!occluder.isPointVisible(sample.world))return;
            pixel.x=(1+(matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12])/w)*viewport.W/2;
            pixel.y=(1-(matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13])/w)*viewport.H/2;
            return pixel;
        };
    }else{
        if(!svgView)return;
        const box=svgView.svg.viewBox.baseVal;
        key=[box.x,box.y,box.width,box.height,viewport.right,viewport.bottom].join(",");
        if(view.sceneKey===key)return;
        ratio=box.width/svgView.fitWidth;
        const transform=svgView.svg.getScreenCTM();
        if(!transform)return;
        projectPoint=sample=>{
            sample.svg??=project(sample.coordinates);
            const [x,y]=sample.svg;
            return {x:transform.a*x+transform.c*y+transform.e-left,y:transform.b*x+transform.d*y+transform.f-top};
        };
    }
    view.sceneKey=key;
    // 只在原始点位几乎不重叠时才解除网格、显示原点位；用滞回避免在临界缩放处反复切换。
    const overlap=rentOverlapRatio(view.samples,projectPoint,viewport);
    const raw=overlap<=(view.raw?rentSparseExit:rentSparseEnter);
    const range=raw?0:ratio>.97?28:ratio>.94?22:14;
    const result=rentBins(view.samples,projectPoint,viewport,view.breaks,range);
    const modeChanged=view.raw!==raw;
    if(rentHovered){
        leaveCommercialPoint();
        setRentHover(null);
    }
    view.raw=raw;view.groups=result.groups;view.visibleCount=result.visibleCount;
    if(globe)paintRentCesium(view);else paintRentFallback(view);
    const clusters=raw?[]:view.groups.filter(g=>g.count>1);
    for(const [id,value] of [["rent-visible-clusters",clusters.length],
        ["rent-visible-points",result.visibleCount-clusters.reduce((sum,g)=>sum+g.count,0)],
        ["rent-visible-high",clusters.filter(g=>g.level===view.breaks.length).length]]){
        const field=$(id),label=num(value);
        if(field&&field.textContent!==label)field.textContent=label;
    }
    // 聚类状态条（地图边缘）：仅在聚类点图层显示；最高租金档放入悬停提示。
    const stripClusters=$("rent-strip-clusters"),stripPoints=$("rent-strip-points"),strip=$("rent-cluster-strip");
    const singles=result.visibleCount-clusters.reduce((sum,g)=>sum+g.count,0);
    if(stripClusters)stripClusters.textContent=num(clusters.length);
    if(stripPoints)stripPoints.textContent=num(singles);
    if(strip)strip.title=clusters.length?`最高租金档聚类 ${num(clusters.filter(g=>g.level===view.breaks.length).length)} 个`:"当前视图暂无聚类";
    if(modeChanged)legend("group");
}
function prepareRentInteraction(marker,group,view){
    marker.rentGroup=group;
    if(group.count===1){
        const sample=group.samples[0];
        rememberCommercialPoint(marker,sample.props,sample.coordinates);
    }
    return view.colors[group.level];
}
function paintRentFallback(view){
    const overlay=$("rent-clusters"),fragment=document.createDocumentFragment();
    const previous=new Map([...overlay.children].map(node=>[node.dataset.key,node]));
    for(const group of view.groups){
        const point=view.raw||group.count===1,key=group.ids.join(",")+(point?"/point":"");
        let marker=previous.get(key);
        if(!marker){
            marker=document.createElement("button");marker.type="button";marker.dataset.key=key;
            marker.className=point?"rent-marker rent-single":"rent-marker";
            fragment.append(marker);
        }
        previous.delete(key);
        const color=prepareRentInteraction(marker,group,view);
        marker.style.setProperty("--marker-color",color);
        marker.style.setProperty("--marker-ink",rentInk(color));
        const texture=point?null:rentTexture(color,group.diameter);
        if(texture){
            texture.url??=texture.canvas.toDataURL();
            marker.style.backgroundImage='url("'+texture.url+'")';
        }
        const size=texture?.size??5;
        marker.style.width=marker.style.height=size+"px";
        marker.style.left=group.x+"px";marker.style.top=group.y+"px";
        const count=point||!rentShowLabels?"":num(group.count);
        if(marker.textContent!==count)marker.textContent=count;
        marker.setAttribute("aria-label",group.count===1?commercialPoints.get(marker).label:num(group.count)+" 个租金样本");
    }
    for(const marker of previous.values()){
        if(marker===commercialHighlight?.target)closeCommercialPoint();
        marker.remove();
    }
    overlay.append(fragment);
}
function paintRentCesium(view){
    const scene=viewer.scene;
    if(!rentRenderer||rentRenderer.scene!==scene){
        const blendOption=Cesium.BlendOption.TRANSLUCENT;
        const billboards=scene.primitives.add(new Cesium.BillboardCollection({scene,blendOption}));
        const points=scene.primitives.add(new Cesium.PointPrimitiveCollection({blendOption}));
        const labels=scene.primitives.add(new Cesium.LabelCollection({scene,blendOption}));
        rentRenderer={scene,billboards,points,labels,collections:[billboards,points,labels],icons:[],dots:[],msaaSamples:scene.msaaSamples};
    }
    // Textures and point shaders already smooth their edges in the cluster view.
    if(scene.msaaSamples!==1)scene.msaaSamples=1;
    const renderer=rentRenderer;
    if($("rent-clusters").childElementCount)$("rent-clusters").replaceChildren();
    let i=0,j=0;
    const depth={disableDepthTestDistance:Number.POSITIVE_INFINITY};
    for(const group of view.groups){
        const color=view.colors[group.level];
        if(view.raw||group.count===1){
            const sample=group.samples[0],index=j++;
            const slot=renderer.dots[index]??={point:renderer.points.add({...depth,pixelSize:5,outlineWidth:0})};
            if(slot.rentGroup?.samples[0]!==sample){
                slot.point.position=sample.world;slot.point.id=slot;
                if(commercialHighlight?.target===slot)closeCommercialPoint();
                commercialPoints.delete(slot);
            }
            slot.rentGroup=group;
            if(slot.color!==color){slot.color=color;slot.point.color=rentCesiumColor(color).withAlpha(.93)}
            slot.point.show=true;
        }else{
            const index=i++,slot=renderer.icons[index]??=({
                billboard:renderer.billboards.add(depth),
                label:renderer.labels.add({...depth,
                    font:"700 12px Arial, sans-serif",style:Cesium.LabelStyle.FILL,
                    horizontalOrigin:Cesium.HorizontalOrigin.CENTER,
                    verticalOrigin:Cesium.VerticalOrigin.CENTER,
                    outlineWidth:0,showBackground:false})
            });
            const position=viewer.camera.pickEllipsoid(new Cesium.Cartesian2(group.x,group.y))||group.samples[0].world;
            const texture=rentTexture(color,group.diameter,slot===rentHovered);
            if(slot.texture!==texture.key){
                slot.billboard.setImage(texture.key,texture.canvas);slot.texture=texture.key;
                slot.billboard.width=slot.billboard.height=texture.size;
            }
            slot.rentGroup=group;slot.color=color;
            slot.billboard.position=position;slot.billboard.id=slot;slot.billboard.show=true;
            slot.label.position=position;slot.label.id=slot;slot.label.show=rentShowLabels;
            const count=String(group.count);
            if(slot.label.text!==count)slot.label.text=count;
            const ink=rentInk(color);
            if(slot.ink!==ink){slot.ink=ink;slot.label.fillColor=rentCesiumColor(ink)}
        }
    }
    for(let k=i;k<renderer.icons.length;k++){renderer.icons[k].billboard.show=false;renderer.icons[k].label.show=false}
    for(let k=j;k<renderer.dots.length;k++)renderer.dots[k].point.show=false;
    renderer.billboards.show=renderer.labels.show=i>0;renderer.points.show=j>0;
    scene.requestRender();
}
function setRentHover(slot){
    if(rentHovered===slot)return;
    for(const [marker,active] of [[rentHovered,false],[slot,true]]){
        if(!marker)continue;
        if(marker.billboard){
            const texture=rentTexture(marker.color,marker.rentGroup.diameter,active);
            marker.billboard.setImage(texture.key,texture.canvas);
            marker.texture=texture.key;
            marker.billboard.scale=active?1.07:1;
        }else marker.point.pixelSize=active?6:5;
    }
    rentHovered=slot;
    if(rentRenderer&&!rentRenderer.scene.isDestroyed())rentRenderer.scene.requestRender();
}
function rentClusterSummary(group){
    if(group.medianRent===undefined){
        const values=group.samples.map(s=>s.value).sort((a,b)=>a-b),middle=Math.floor(values.length/2);
        group.medianRent=values.length%2?values[middle]:(values[middle-1]+values[middle])/2;
    }
    return num(group.count)+" 个样本 · 均值 "+num(group.meanRent,2)+" · 中位数 "+num(group.medianRent,2)
        +" · "+num(group.minRent,2)+"–"+num(group.maxRent,2)+" 元/㎡·月";
}
function showRentClusterList(group,x,y){
    const list=$("rent-cluster-list");
    list.innerHTML='<div class="commercial-point-heading"><h3>重叠租金样本</h3><button type="button" aria-label="关闭样本列表">×</button></div>';
    list.querySelector("button").onclick=()=>{list.hidden=true};
    const rows=document.createElement("ul");
    for(const sample of group.samples){
        const row=document.createElement("li");
        row.textContent=sample.props.label||num(sample.value,2)+" 元/㎡·月";
        rows.append(row);
    }
    list.append(rows);list.hidden=false;
    positionCommercialPoint(list,x,y);
}
function zoomRentCluster(group,x,y){
    const first=group.samples[0],same=group.samples.every(sample=>sample.location===first.location);
    if(same){showRentClusterList(group,x,y);return}
    let lng=0,lat=0;
    for(const sample of group.samples){lng+=sample.coordinates[0];lat+=sample.coordinates[1]}
    const center=[lng/group.count,lat/group.count],v=safeViewport();
    if(cesiumReady&&$("fallback").hidden){
        const span=Math.max(group.right-group.left,group.bottom-group.top);
        const height=viewer.camera.positionCartographic.height;
        const nextHeight=Math.max(90,Math.min(rentHomeHeight()*.84,height*Math.max(.2,span/Math.min(v.right-v.left,v.bottom-v.top)*1.8)));
        const mpp=2*nextHeight*Math.tan(viewer.camera.frustum.fovy/2)/v.H;
        center[0]-=(v.cx-v.W/2)*mpp/(111320*Math.cos(Cesium.Math.toRadians(center[1])));
        center[1]+=(v.cy-v.H/2)*mpp/111132;
        viewer.camera.flyTo({destination:Cesium.Cartesian3.fromDegrees(...center,nextHeight),duration:.55,
            orientation:{heading:0,pitch:-Math.PI/2,roll:0}});
    }else{
        const {svg,fitWidth}=svgView,box=svg.viewBox.baseVal;
        const width=Math.max(fitWidth/32,box.width*.52),height=box.height*width/box.width;
        const [cx,cy]=project(center);
        svg.setAttribute("viewBox",[cx-v.cx*width/v.W,cy-v.cy*height/v.H,width,height].join(" "));
        sizeCommercialSvgPoints();scheduleRentClusters(true);
    }
}
function handleRentMarker(marker,x,y,click=false){
    const group=marker?.rentGroup;
    if(!group){
        setRentHover(null);
        if(click){closeCommercialPoint();$("rent-cluster-list").hidden=true}else leaveCommercialPoint();
        return;
    }
    if(click){
        $("rent-cluster-list").hidden=true;
        if(group.count>1){closeCommercialPoint();zoomRentCluster(group,x,y);return}
    }
    const globe=!(marker instanceof Element);
    if(globe)setRentHover(marker);
    if(group.count===1){
        const sample=group.samples[0];
        if(globe&&!commercialPoints.has(marker))rememberCommercialPoint(marker,sample.props,sample.coordinates);
        if(globe){
            const detail=commercialPoints.get(marker);
            detail.highlight=active=>setRentHover(active?marker:null);
        }
        const details=commercialPoints.get(marker);
        if(click)openCommercialPoint(details,x,y);else hoverCommercialPoint(details,x,y);
        return;
    }
    leaveCommercialPoint();
    if(!$("commercial-point-popup").hidden)return;
    if(globe)setRentHover(marker);
    const tip=$("commercial-point-tooltip");
    tip.textContent=rentClusterSummary(group);tip.hidden=false;
    positionCommercialPoint(tip,x,y);
}
function bindRentClusterMap(){
    const overlay=$("rent-clusters");
    overlay.addEventListener("pointermove",event=>handleRentMarker(event.target.closest(".rent-marker"),event.clientX,event.clientY));
    overlay.addEventListener("pointerout",event=>{if(event.target!==event.relatedTarget)leaveCommercialPoint()});
    overlay.addEventListener("click",event=>{
        const marker=event.target.closest(".rent-marker");
        if(!marker)return;
        const box=marker.getBoundingClientRect();
        handleRentMarker(marker,box.left+box.width/2,box.top+box.height/2,true);
    });
    overlay.addEventListener("wheel",event=>{
        event.preventDefault();
        svgView?.svg.dispatchEvent(new WheelEvent("wheel",{
            deltaY:event.deltaY,deltaMode:event.deltaMode,clientX:event.clientX,clientY:event.clientY,bubbles:true,cancelable:true
        }));
    },{passive:false});
}

