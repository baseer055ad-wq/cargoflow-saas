// ===== Per-document PDF engine (dedicated layouts per document type) =====
function pdfMakeKit(pdf,page,font,fontBold,rgb,pw,ph,margin){
  const INK=rgb(0.05,0.08,0.12),MUTE=rgb(0.40,0.45,0.50),GRID=rgb(0.58,0.63,0.68),LIGHT=rgb(0.94,0.96,0.97),HEADFILL=rgb(0.90,0.93,0.95),WHITE=rgb(1,1,1);
  const S=s=>String(s??'').replace(/[\u2018\u2019]/g,"'").replace(/[\u201C\u201D]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/\u2192/g,'->').replace(/\u00A0/g,' ').replace(/[^\x00-\xFF]/g,'');
  const st={page,pn:1,y:ph-margin};
  const k={
    rgb,S,INK,MUTE,GRID,LIGHT,HEADFILL,WHITE,font,fontBold,st_code:'CF',
    get page(){return st.page},get y(){return st.y},set y(v){st.y=v},get pn(){return st.pn},get margin(){return margin},get pw(){return pw},get ph(){return ph},
    hex(h){const n=parseInt(h,16);return rgb(((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255)},
    fw(t,sz,b){return (b?fontBold:font).widthOfTextAtSize(S(t),sz)},
    space(n){st.y-=n},
    abs(t,x,y,{size=8.5,bold=false,color=INK,align='left'}={}){let px=x;const w=(bold?fontBold:font).widthOfTextAtSize(S(t),size);if(align==='center')px=x-w/2;else if(align==='right')px=x-w;st.page.drawText(S(t),{x:px,y,size,font:bold?fontBold:font,color});return y-size},
    at(t,x,{size=8.5,bold=false,color=INK,align='left'}={}){st.y=this.abs(t,x,st.y,{size,bold,color,align});return st.y},
    fit(t,maxW,size=8,bold=false){t=S(t);const f=bold?fontBold:font;if(f.widthOfTextAtSize(t,size)<=maxW)return t;for(let i=t.length;i>0;i--){const c=t.slice(0,i)+'..';if(f.widthOfTextAtSize(c,size)<=maxW)return c}return '..'},
    wrap(t,maxW,size=8,bold=false){t=S(t);const f=bold?fontBold:font;const out=[];for(const raw of String(t).split('\n')){let line='';for(const w of raw.split(/\s+/)){const test=line?line+' '+w:w;if(f.widthOfTextAtSize(test,size)<=maxW)line=test;else{if(line)out.push(line);line=w}}if(line)out.push(line)}return out.length?out:['']},
    box(x,y,w,h,{fill,line=GRID,lw=0.75}={}){st.page.drawRectangle({x,y,width:w,height:h,color:fill,borderColor:line,borderWidth:lw})},
    hline(x1,x2,y,{color=INK,lw=1}={}){st.page.drawLine({start:{x:x1,y},end:{x:x2,y},thickness:lw,color})},
    newPage(){this.pageFooter();st.page=pdf.addPage([pw,ph]);st.pn++;st.y=ph-margin},
    ensure(h){if(st.y-h<margin+26)this.newPage()},
    pageFooter(){const fy=margin-4;this.abs((this.st_code||'CF')+' · CargoFlow workspace document',margin,fy,{size:6.5,color:MUTE});this.abs('Preparation record only - not a certified original.',pw/2,fy,{size:6.5,color:MUTE,align:'center'});this.abs('Page '+st.pn,pw-margin,fy,{size:6.5,color:MUTE,align:'right'})},
    finish(){this.pageFooter()},
    head({title,subtitle,d,co,accentRgb}){
      const contentW=pw-2*margin
      let x=margin,y=st.y
      this.abs(this.fit(co.name,contentW*0.58,13,true),x,y,{size:13,bold:true});y-=15
      const coLines=[co.address,co.phone&&co.email?co.phone+' · '+co.email:(co.phone||co.email||''),co.ntn?'NTN: '+co.ntn:'',co.strn?'STRN: '+co.strn:''].filter(Boolean)
      for(const l of coLines.slice(0,4)){this.abs(this.fit(l,contentW*0.58,7.5),x,y,{size:7.5,color:MUTE});y-=9.5}
      let rx=margin+contentW,ry=st.y
      this.abs(title,rx,ry,{size:15,bold:true,color:accentRgb,align:'right'});ry-=13
      if(subtitle){this.abs(this.fit(subtitle,contentW*0.5,7.5),rx,ry,{size:7.5,color:MUTE,align:'right'});ry-=9.5}
      const meta=[['No. ',d.number],['Date ',d.date||today()],['Currency ',d.currency||'USD']].filter(m=>m[1])
      for(const [lbl,val] of meta){this.abs(lbl+val,rx,ry,{size:8,bold:true,align:'right'});ry-=10}
      st.y=Math.min(y,ry)-4
      this.hline(margin,margin+contentW,st.y,{color:accentRgb,lw:2.2});st.y-=16
      return st.y
    },
    partyBox(x,y,w,title,lines,accentRgb,{minH=64,size=8}={}){
      const titleH=13,innerW=w-10
      const wrapped=[];for(const l of (lines&&lines.length?lines:['—']))wrapped.push(...this.wrap(l,innerW,size))
      const h=Math.max(minH,titleH+4+wrapped.length*(size+3)+8)
      this.box(x,y-h,w,h)
      this.box(x,y-13,w,13,{fill:accentRgb,line:accentRgb})
      this.abs(this.fit(title,w-8,7.5,true),x+5,y-9.5,{size:7.5,bold:true,color:WHITE})
      let ty=y-13-11
      for(const l of wrapped){this.abs(l,x+5,ty,{size});ty-=size+3}
      return h
    },
    kvTable(x,y,w,pairs,{labelW=120,size=8,rowH=14,title=null}={}){
      const rows=pairs.filter(p=>p[1]!==undefined&&p[1]!==null&&String(p[1]).length)
      if(!rows.length)return y
      if(title){this.box(x,y-rowH,w,rowH,{fill:LIGHT});this.abs(this.fit(title,w-8,8,true),x+5,y-rowH+4,{size:8,bold:true});y-=rowH}
      for(const [lbl,val] of rows){
        if(y-rowH<margin+26)this.newPage()
        const wrapped=this.wrap(val,w-labelW-10,size)
        const hh=Math.max(rowH,wrapped.length*(size+3)+7)
        this.box(x,y-hh,labelW,hh);this.box(x+labelW,y-hh,w-labelW,hh)
        this.abs(this.fit(lbl,labelW-8,size,true),x+4,y-hh+4,{size,bold:true})
        let vy=y-hh+4
        for(const wl of wrapped){this.abs(wl,x+labelW+5,vy,{size});vy-=size+3}
        y-=hh
      }
      return y
    },
    table(x,widths,header,rows,{size=7.5,rowH=14,aligns=[],wrapCols=[],headerFill=null,title=null}={}){
      const contentW=widths.reduce((a,b)=>a+b,0)
      let firstPage=true
      const drawHead=()=>{
        if(title&&firstPage){this.box(x,st.y-rowH,contentW,rowH,{fill:LIGHT});this.abs(this.fit(title,contentW-8,8,true),x+5,st.y-rowH+4,{size:8,bold:true});st.y-=rowH}
        let cx=x
        header.forEach((h,i)=>{this.box(cx,st.y-rowH,widths[i],rowH,{fill:headerFill||HEADFILL});this.abs(this.fit(h,widths[i]-4,size,true),cx+3,st.y-rowH+4.5,{size,bold:true});cx+=widths[i]})
        st.y-=rowH
      }
      drawHead()
      rows.forEach(r=>{
        const cells=r.map((c,i)=>{
          const txt=String(c??'')
          return wrapCols.includes(i)?this.wrap(txt,widths[i]-6,size):[this.fit(txt,widths[i]-6,size)]
        })
        const maxLines=Math.max(...cells.map(c=>c.length))
        const hh=Math.max(rowH,maxLines*(size+2.6)+6)
        if(st.y-hh<margin+26){this.newPage();firstPage=false;drawHead()}
        let cx=x
        cells.forEach((lines,i)=>{
          this.box(cx,st.y-hh,widths[i],hh)
          const a=aligns[i]||'left'
          let ty=st.y-hh+4.5
          for(const wl of lines){
            let px=cx+3
            if(a==='center')px=cx+(widths[i]-this.fw(wl,size))/2
            else if(a==='right')px=cx+widths[i]-3-this.fw(wl,size)
            this.abs(wl,px,ty,{size});ty+=size+2.6
          }
          cx+=widths[i]
        })
        st.y-=hh
      })
      return st.y
    },
    tableTotal(labelW,label,value,{size=8,accentRgb=null}={}){
      const contentW=pw-2*margin,hh=16
      if(st.y-hh<margin+26)this.newPage()
      this.box(margin,st.y-hh,labelW,hh,{fill:LIGHT})
      this.abs(label,margin+6,st.y-hh+5,{size,bold:true})
      this.box(margin+labelW,st.y-hh,contentW-labelW,hh,{fill:accentRgb||LIGHT})
      this.abs(String(value),margin+contentW-6,st.y-hh+5,{size,bold:true,align:'right',color:accentRgb?WHITE:INK})
      st.y-=hh
      return st.y
    },
    signatures(cols,{lineGap=26,size=8}={}){
      const contentW=pw-2*margin
      const colW=contentW/cols.length
      const rows=Math.max(...cols.map(c=>c.fields.length))
      const hh=rows*lineGap+22
      if(st.y-hh<margin+26)this.newPage()
      const y0=st.y
      cols.forEach((c,ci)=>{
        const x=margin+ci*colW
        this.abs(c.caption,x,y0-10,{size,bold:true})
        let ty=y0-10-lineGap
        for(const f of c.fields){if(String(f??'').length)this.abs(this.fit(f,colW-24,7.5),x,ty,{size:7.5,color:MUTE});ty-=lineGap}
        this.hline(x+4,x+colW-24,ty+10,{color:INK,lw:0.8})
      })
      st.y=y0-hh
      return st.y
    },
    noteBox(text,{title=null,size=8}={}){
      const contentW=pw-2*margin
      const lines=this.wrap(text,contentW-16,size)
      const hh=lines.length*(size+3)+14+(title?13:0)
      if(st.y-hh<margin+26)this.newPage()
      this.box(margin,st.y-hh,contentW,hh)
      let ty=st.y-hh+8
      if(title){this.abs(title,margin+8,ty,{size,bold:true});ty-=13}
      for(const l of lines){this.abs(l,margin+8,ty,{size});ty-=size+3}
      st.y-=hh+6
      return st.y
    }
  }
  return k
}
