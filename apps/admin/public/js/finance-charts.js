const chartColors=['#21654d','#4976a8','#af651e','#71529a','#a73945'];
const chartInk='#324b41';
const gridColor='#dce5e0';
const axisFormat=new Intl.NumberFormat('vi-VN',{notation:'compact',maximumFractionDigits:1});

function barChart(context,width,height,{labels,series}) {
  const values=series.flatMap(entry=>entry.values).filter(Number.isFinite);
  const upper=Math.max(0,...values),lower=Math.min(0,...values);
  const spread=upper-lower;
  const unit=spread?10**Math.floor(Math.log10(spread/4)):1;
  const step=spread?Math.ceil(spread/(4*unit))*unit:1;
  const top=upper||!lower?Math.max(step,Math.ceil(upper/step)*step):0;
  const bottom=Math.floor(lower/step)*step;
  const left=Math.min(58,width*.26),right=width-10,first=12,last=height-32;
  const y=value=>last-(value-bottom)/(top-bottom)*(last-first);
  const groupWidth=(right-left)/labels.length;
  const barWidth=Math.min(32,groupWidth*.78/series.length);
  context.font='12px system-ui, sans-serif';
  context.textBaseline='middle';
  for (let value=bottom;value<=top;value+=step) {
    const point=y(value);
    context.strokeStyle=value===0?'#788f84':gridColor;
    context.beginPath();
    context.moveTo(left,point);
    context.lineTo(right,point);
    context.stroke();
    context.textAlign='right';
    context.fillStyle=chartInk;
    context.fillText(axisFormat.format(value),left-7,point);
  }
  const gap=Math.max(1,Math.ceil(46/groupWidth));
  labels.forEach((label,index)=>{
    const center=left+groupWidth*(index+.5);
    if (index%gap===0) {
      context.fillStyle=chartInk;
      context.textAlign='center';
      context.fillText(label,center,last+17);
    }
    series.forEach((entry,seriesIndex)=>{
      const value=entry.values[index];
      if (!Number.isFinite(value)||value===0) return;
      const x=center+barWidth*(seriesIndex-series.length/2);
      const point=y(value),baseline=y(0);
      context.fillStyle=value<0?'#a73945':chartColors[seriesIndex];
      context.fillRect(x,Math.min(point,baseline),Math.max(1,barWidth-2),Math.max(1,Math.abs(point-baseline)));
    });
  });
}

function pieChart(context,width,height,amounts,unit) {
  const total=amounts.reduce((sum,value)=>sum+value,0);
  const radius=Math.min(width,height)/2-9;
  if (radius<=0) return;
  if (!total) {
    context.beginPath();
    context.arc(width/2,height/2,radius*.815,0,Math.PI*2);
    context.lineWidth=radius*.37;
    context.strokeStyle=gridColor;
    context.stroke();
  }
  let start=-Math.PI/2;
  amounts.forEach((value,index)=>{
    if (!value) return;
    const end=start+value/total*Math.PI*2;
    context.beginPath();
    context.arc(width/2,height/2,radius,start,end);
    context.arc(width/2,height/2,radius*.63,end,start,true);
    context.closePath();
    context.fillStyle=chartColors[index];
    context.fill();
    start=end;
  });
  context.textAlign='center';
  context.textBaseline='middle';
  context.fillStyle=chartInk;
  context.font='600 16px system-ui, sans-serif';
  context.fillText(axisFormat.format(total)+(unit?' '+unit:''),width/2,height/2);
}

for (const canvas of document.querySelectorAll('[data-finance-chart]')) {
  const values=JSON.parse(canvas.dataset.values);
  const draw=canvas.dataset.financeChart==='bar'?barChart:pieChart;
  const observer=new ResizeObserver(([entry])=>{
    const {width,height}=entry.contentRect;
    if (width<60||height<60) return;
    const scale=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(width*scale);
    canvas.height=Math.round(height*scale);
    const context=canvas.getContext('2d');
    if (context) {
      context.scale(scale,scale);
      draw(context,width,height,values,canvas.dataset.unit);
    }
  });
  observer.observe(canvas);
}
