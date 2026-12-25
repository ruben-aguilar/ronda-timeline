import { launchSceneBrowser, prepareScene } from './local-scene.mjs';
// Run against the Vite dev server: checks geometric invariants, not screenshot pixels.
import assert from 'node:assert/strict';
const browser = await launchSceneBrowser();
try {
  const page=await browser.newPage();
  await prepareScene(page);
  await page.goto(`${process.argv[2]??'http://localhost:5317'}/#year=1793`);
  await page.waitForFunction(()=>window.__ronda);
  const result=await page.evaluate(async()=>{
    const {terrainSurface,masonryWall}=await import('/src/modern-geometry.ts');
    const {createBuildings}=await import('/src/buildings.ts');
    const {createBalconies}=await import('/src/balconies.ts');
    const {loadDem,elevation,surfaceHeight,Y_OFFSET}=await import('/src/data.ts');
    const {bridgeHeight,stoneBridges}=await import('/src/bridge-site.ts');
    const {createQualityMonitor,initialQuality,screenRatio}=await import('/src/device.ts');
    const fail=message=>{throw new Error(message);};
    const near=(a,b,tolerance=0.0001)=>{if(Math.abs(a-b)>tolerance)fail(`${a} != ${b}`);};
    const finite=g=>{for(const [name,attribute] of Object.entries(g.attributes))if(!attribute.array.every(Number.isFinite))fail(`Non-finite ${name}`);};
    const monitor=createQualityMonitor();
    let level=initialQuality;
    const frames=(n,ms)=>{for(let i=0;i<n;i++)level=monitor.sample(ms,level);};
    frames(1,220);frames(71,16.7);near(level,initialQuality);
    frames(144,1000/30);near(level,initialQuality);
    frames(72,45);near(level,initialQuality-1);
    frames(215,16.7);near(level,initialQuality-1);
    frames(1,16.7);near(level,initialQuality);
    if(screenRatio(2,7680,4320,2048)*7680>2048)fail('Exceeded the device texture limit');
    const dem=await loadDem();
    if(!dem.gorge)fail('Missing gorge relief');
    const bridgeClearance=bridgeHeight(5.8,25.9)+Y_OFFSET-surfaceHeight(dem,5.8,-25.9);
    if(bridgeClearance<95||bridgeClearance>105)fail('Unexpected bridge clearance');
    const {features}=await (await fetch('data/modern.json')).json();
    const pool=features.find(f=>f.id===198978807);
    for(const [x,n] of pool.points)near(surfaceHeight(dem,x,n),717.3);
    // The paving uses the 2.5 m grid. A different diagonal in the drawn
    // terrain creates diamond-shaped holes in the lawn on the hotel slope.
    const terrain=window.__ronda.dbg.scene.getObjectByName('Terrain tiles');
    let lawnError=0,lawnTriangles=0;
    for(const tile of terrain.children){
      if(tile.position.x>0||tile.position.z<0||Math.abs(tile.position.x)>500||tile.position.z>500)continue;
      const g=tile.levels[0].object.geometry, p=g.attributes.position, index=g.index.array;
      const centre=tile.position.clone(),corner=centre.clone();
      for(let i=0;i<index.length;i+=3){
        centre.set(0,0,0);
        for(let j=0;j<3;j++)centre.add(corner.fromBufferAttribute(p,index[i+j]));
        centre.multiplyScalar(1/3).add(tile.position);
        const x=centre.x,n=-centre.z;
        if(x<-79||x>-58||n<-20||n>-7)continue;
        lawnError=Math.max(lawnError,Math.abs(centre.y+Y_OFFSET-surfaceHeight(dem,x,n)));
        lawnTriangles++;
      }
    }
    if(!lawnTriangles||lawnError>0.01)fail('Garden does not follow the drawn surface: '+lawnError);
    // Two parallel tracks on the Alameda terrace. The old cliff slope left
    // a deep trough behind the new lip, even where both ends were level.
    for(const inland of [6,14]){
      let last;
      for(let m=0;m<=120;m++){
        const x=-263.2+0.59*m+0.81*inland,n=256-0.81*m+0.59*inland;
        const height=surfaceHeight(dem,x,n);
        if(height<719.5||height>722.5||Math.abs(height-last)>0.24)fail('Break in the Alameda terrace');
        last=height;
      }
    }
    // Half-cell patches and the underlying grid must meet on the same samples.
    for(let i=0;i<=400;i+=2)for(let j=0;j<=400;j+=2){
      const x=i*2.5-497.5,n=497.5-j*2.5;
      const parent=dem.h[(300+j/2)*dem.cols+300+i/2];
      near(surfaceHeight(dem,x,n),parent);
      near(elevation(dem,x,n),parent);
    }
    const river=window.__ronda.dbg.scene.getObjectByName('Guadalevín').geometry;
    finite(river);
    const channel=river.attributes.position;
    for(let i=4;i<channel.count;i+=3)if(channel.getY(i)>channel.getY(i-3))fail('River runs uphill');
    if(channel.getY(1)-channel.getY(channel.count-2)<40)fail('River profile too flat');
    const closest=(x,z)=>{
      let distance=Infinity,best;
      for(let i=1;i<channel.count;i+=3){
        const d=Math.hypot(channel.getX(i)-x,channel.getZ(i)-z);
        if(d<distance){best=i;distance=d;}
      }
      if(distance>2)fail('Waterfall missed the channel');
      return best;
    };
    const lip=closest(-10.2,37.2),outflow=closest(-18,46);
    const drop=channel.getY(lip)-channel.getY(outflow);
    if(!(drop>8&&drop<12&&river.attributes.aSpray.getX(lip)>0.7))fail('Missing cascade: '+drop);
    const wood=window.__ronda.dbg.scene.getObjectByName('Woodland tiles');
    for(let i=1;i<wood.children.length;i+=2){
      const m=wood.children[i].instanceMatrix.array;
      for(let j=0;j<m.length;j+=16){
        const x=m[j+12],z=m[j+14];
        if(Math.abs(x+14)>20||Math.abs(z-41)>20)continue;
        for(let k=lip-30;k<outflow+30;k+=3){
          if(Math.hypot(x-channel.getX(k),z-channel.getZ(k))<1.5)fail('Tree in waterfall');
        }
      }
    }
    for (const site of stoneBridges) {
      const {x,z,deck,start,finish,yaw,open,end,radius,crownDepth,name}=site;
      const c=Math.cos(yaw),s=Math.sin(yaw);
      const mesh=window.__ronda.dbg.scene.getObjectByName(name);
      mesh.traverse(o=>{if(o.geometry)finite(o.geometry);});
      const at=year=>bridgeHeight(x,z,0,year);
      if(Number.isFinite(at(open-1)))fail(name+' deck appeared too early');
      near(at(open),deck);
      if(Number.isFinite(end)&&Number.isFinite(at(end)))fail(name+' deck survives its collapse');
      if(!Number.isFinite(end)) {
        // At both river crossings the walking route meets the ground and
        // follows the street to the other bank, with open water underneath.
        for(const u of [start,finish]){
          near(surfaceHeight(dem,x+u*c,-z+u*s)-Y_OFFSET,deck,0.3);
        }
        let sections=0;
        for(let i=1;i<channel.count;i+=3){
          const dx=channel.getX(i)-x,dz=channel.getZ(i)-z;
          if(Math.abs(dx*s+dz*c)>site.halfWidth)continue;
          const u=dx*c-dz*s;
          if(u<start||u>finish)continue;
          const ceiling=deck-crownDepth-radius+Math.sqrt(radius**2-u**2);
          if(!(ceiling>channel.getY(i)+1))fail(name+' blocks the river');
          sections++;
        }
        if(sections<4)fail(name+' misses the river course');
      }
    }
    // Saddle-shaped grid: a large unsplit polygon would intersect this terrain.
    const height=(x,n)=>Math.sin(x/5)*2+Math.cos(n/5)*3;
    const outline=[[-7,-8],[13,-8],[13,2],[3,2],[3,12],[-7,12]];
    let triangles=0;
    for(const points of [outline,[...outline].reverse()]) {
      const g=terrainSurface(points,height,5,100);finite(g);
      const p=g.attributes.position;let area=0;
      const sample=(x,n)=>{
        const x0=Math.floor((x+47.5)/5)*5-47.5,n0=Math.floor((n+47.5)/5)*5-47.5;
        const u=(x-x0)/5,v=(n-n0)/5;
        const sw=height(x0,n0),ne=height(x0+5,n0+5);
        return v>=u?sw+(height(x0,n0+5)-sw)*v+(ne-height(x0,n0+5))*u
          :sw+(height(x0+5,n0)-sw)*u+(ne-height(x0+5,n0))*v;
      };
      for(let i=0;i<p.count;i+=3) {
        let x=0,n=0,y=0;
        for(let j=0;j<3;j++){x+=p.getX(i+j)/3;n-=p.getZ(i+j)/3;y+=p.getY(i+j)/3;}
        near(y,sample(x,n)+0.045);
        area+=((p.getX(i+1)-p.getX(i))*(-p.getZ(i+2)+p.getZ(i))+(p.getZ(i+1)-p.getZ(i))*(p.getX(i+2)-p.getX(i)))/2;
      }
      near(area,300);triangles+=p.count/3;g.dispose();
    }
    const wall=masonryWall([[0,0],[10,0],[10,10]],()=>0,5,1.5);finite(wall);
    const wp=wall.attributes.position,wn=wall.attributes.normal;
    for(let i=0;i<wp.count;i+=3) {
      if([0,1,2].every(j=>Math.abs(wp.getY(i+j)-5)<0.001) && wn.getY(i)<0.99)fail('Wall cap faces down');
      // Straight north face must face north, not into the wall.
      if([0,1,2].every(j=>Math.abs(wp.getZ(i+j)+0.75)<0.001) && wn.getZ(i)>-0.99)fail('Wall side faces inward');
    }
    wall.dispose();
    const records=[
      [1800,2,7200,[[0,0,200,0,200,100,100,100,100,200,0,200]],'1','C',1900],
      [1800,2,7200,[[400,0,640,0,640,200,400,200],[440,40,440,160,600,160,600,40]],'1','C',1900],
      [1800,2,7200,[[800,0,900,0,900,100,800,100]],'1','C',1900],
      [1800,2,7200,[[1000,0,1100,0,1100,100,1000,100]],'3','-',1900],
      // The repeated corner must not hide a concave turn from the clipper.
      [1800,2,7200,[[1200,0,1400,0,1400,100,1330,100,1330,100,1330,200,1200,200]],'1','C',1900],
    ];
    const buildings=createBuildings({origin:{x:0,y:0,size:4000},parts:records},()=>false,{});
    await buildings.ready;
    const g=buildings.mesh.children[0].geometry;finite(g);
    buildings.setYear(2026,1);
    const p=g.attributes.position,info=g.attributes.aInfo,idx=g.index;
    let roofArea=0,hips=0;
    const eaves=new Set(),roofCorners=new Set();
    const key=i=>[p.getX(i),p.getY(i),p.getZ(i)].map(c=>c.toFixed(3)).join(',');
    for(let i=0;i<g.drawRange.count;i+=3) {
      const a=idx.getX(i),b=idx.getX(i+1),c=idx.getX(i+2),kind=info.getZ(a);
      if(kind===3)fail('Historical roof in modern index');
      if(kind===1)hips++;
      for(const v of [a,b,c]){
        if(info.getZ(v)===1&&p.getY(v)>0)eaves.add(key(v));
        if(info.getZ(v)===4)roofCorners.add(key(v));
      }
      if(kind===4)roofArea+=Math.abs((p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))-(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a)))/2;
    }
    near(roofArea,300+288+100+330,0.002);
    if(!hips||!eaves.size)fail('Missing wall intersections at roof hips');
    for(const corner of eaves)if(!roofCorners.has(corner))fail(`Open edge at ${corner}`);
    buildings.setYear(1990,1);
    for(let i=0;i<g.drawRange.count;i++)if(info.getZ(g.index.getX(i))>3)fail('Modern roof geometry in historical index');
    g.dispose();buildings.mesh.children[0].material.dispose();
    // Verify the real city's complete attribute buffers, including square roofs.
    let actualVertices=0,lowestClearance=Infinity,shadedWalls=0,shadedRoofs=0;
    window.__ronda.dbg.scene.getObjectByName('City blocks').traverse(o=>{
      if (!o.geometry) return;
      finite(o.geometry);
      const {position, aInfo, aB} = o.geometry.attributes;
      actualVertices+=position.count;
      // The skyline shares an unsigned field with the two roof mode bits.
      for (let i=0; i<position.count; i++) {
        const kind=aInfo.getZ(i), packed=aB.getW(i), shade=packed >> 2;
        if ((packed & 3)>2 || shade>255) fail('Invalid packed roof attributes');
        if (kind===3 && shade!==0) fail('Present-day shade on a historical roof');
        if (kind<=1 && shade>0) shadedWalls++;
        if ((kind===2 || kind===4) && shade>0) shadedRoofs++;
      }
      // The first two vertices of each wall form its base. Check intermediate
      // points too, since a long wall can cross a dip between high corners.
      for(let i=0;i<position.count;i++){
        if(aInfo.getZ(i)!==0)continue;
        if(aInfo.getZ(i+1)!==0)fail('Unpaired wall foot');
        const x=position.getX(i),n=-position.getZ(i);
        const dx=position.getX(i+1)-x,dn=-position.getZ(i+1)-n;
        const bottom=aInfo.getY(i)*0.1+Y_OFFSET;
        const steps=Math.ceil(Math.hypot(dx,dn)*2);
        for(let j=0;j<=steps;j++){
          const h=surfaceHeight(dem,x+dx*j/steps,n+dn*j/steps);
          lowestClearance=Math.min(lowestClearance,h-bottom);
        }
        i++;
      }
    });
    if(lowestClearance < 0)fail(`Floating foundation by ${-lowestClearance} m`);
    if(!shadedWalls || !shadedRoofs)fail('Missing city skyline occlusion');
    // In a dense block the closest opening can be the last record, even
    // when every other placement is in range and facing the camera.
    const r=window.__ronda, scene=r.dbg.scene, eye=scene.position.clone();
    const rails=createBalconies();
    const capacity=rails.mesh.instanceMatrix.count;
    const sites=new Float32Array((capacity+15)*5);
    for(let i=0;i<=capacity+14;i++)sites.set([(capacity+14-i)*0.2,0,-1,0,1],i*5);
    rails.register({distanceToPoint:()=>0},sites);
    rails.update(eye,true);
    near(rails.mesh.count,capacity);
    const matrix=scene.matrix.clone();
    for(let i=0;i<capacity;i++){
      rails.mesh.getMatrixAt(i,matrix);
      near(matrix.elements[12],i*0.2);
    }
    rails.update(eye,false);
    near(rails.mesh.count,0);
    rails.mesh.dispose();rails.mesh.geometry.dispose();rails.mesh.material.dispose();
    let balconies=0,lowestBalcony=Infinity;
    for(const view of ['socorro','santamaria','toros','puente']){
      r.view(2026,view);
      const mesh=scene.getObjectByName('Iron balconies');
      if(mesh.count>mesh.instanceMatrix.count)fail('Balcony buffer overflow');
      for(let i=0;i<mesh.count;i++){
        mesh.getMatrixAt(i,matrix);
        const a=matrix.elements;
        for(const side of [-0.93,0,0.93]){
          const x=a[12]-a[2]*0.49+a[0]*side,n=-a[14]-a[0]*0.49-a[2]*side;
          lowestBalcony=Math.min(lowestBalcony,a[13]+Y_OFFSET-surfaceHeight(dem,x,n));
        }
        balconies++;
      }
    }
    if(!balconies||lowestBalcony<2.249)fail('Balcony at pavement level');
    r.view(2021,'socorro');
    near(scene.getObjectByName('Iron balconies').count,0);
    return {terrainTriangles:triangles,roofArea,hips,eaves:eaves.size,actualVertices,lowestClearance,shadedWalls,shadedRoofs,
      balconies,lowestBalcony,bridgeClearance,riverSections:channel.count/3,drop,lawnTriangles,lawnError,qualityAfterRecovery:level};
  });
  assert.ok(result.actualVertices>900000&&result.actualVertices<1000000,'All building blocks must fit the vertex budget');
  console.log(JSON.stringify(result,null,2));
} finally {await browser.close();}
