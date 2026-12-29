// Inline CSS and JS for report.html. No external fonts, scripts or images.

export const STYLE = `
:root{
  --bg:#f7f7f5;--surface:#ffffff;--surface2:#f0f0ec;--text:#1d1d1b;--muted:#6b6b66;--border:#e2e2dc;
  --accent:#1f6feb;--pos:#1a7f37;--neg:#cf222e;
  --chg:#d9480f;--chg-bg:#fff1d6;--add:#2b8a3e;--add-bg:#dcf5e1;--del:#c92a2a;--del-bg:#ffe0e0;
  --ctx:#8a8a84;--ctx-bg:#f4f4f1;--neu:#1864ab;--neu-bg:#e3f0ff;--db:#5f3dc4;--db-bg:#ede6ff;--term:#343a40;--term-bg:#e9ecef;
  --edge:#5c5c57;--inf:#8250df;--inf-bg:#f3ecff;--ext:#0a7f5a;--ext-bg:#e0f5ec;--prv:#9a6700;--prv-bg:#fff4d4;--fac:#0b6bcb;--fac-bg:#e2efff;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  --cjk:"PingFang SC","Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans CJK SC","Noto Sans CJK JP","Noto Sans SC","Noto Sans JP","Microsoft YaHei","Yu Gothic","Meiryo","Source Han Sans SC";
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,var(--cjk),sans-serif;
}
:root:lang(ja){--cjk:"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans CJK JP","Noto Sans JP","Yu Gothic","Meiryo","PingFang SC","Noto Sans CJK SC","Microsoft YaHei"}
@media (prefers-color-scheme:dark){:root{
  --bg:#141413;--surface:#1d1d1b;--surface2:#262624;--text:#ececea;--muted:#a3a39d;--border:#34342f;
  --accent:#58a6ff;--pos:#3fb950;--neg:#f85149;
  --chg:#ff922b;--chg-bg:#3a2a12;--add:#51cf66;--add-bg:#173822;--del:#ff6b6b;--del-bg:#40191b;
  --ctx:#8c8c86;--ctx-bg:#22221f;--neu:#74c0fc;--neu-bg:#132a40;--db:#b197fc;--db-bg:#2a2140;--term:#ced4da;--term-bg:#2c2f33;
  --edge:#a3a39d;--inf:#c297ff;--inf-bg:#2b2040;--ext:#4fd1a5;--ext-bg:#12322a;--prv:#e3b341;--prv-bg:#3a2e10;--fac:#6cb6ff;--fac-bg:#132a44;
}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 var(--sans);overflow-wrap:break-word}
:lang(zh),:lang(ja){line-break:strict;word-break:normal;overflow-wrap:anywhere}
:lang(zh) h3,:lang(ja) h3,:lang(zh) .eyebrow,:lang(ja) .eyebrow,:lang(zh) th,:lang(ja) th,:lang(zh) .meta dt,:lang(ja) .meta dt{letter-spacing:0}
main{max-width:1180px;margin:0 auto;padding:16px}
h1{font-size:clamp(1.35rem,3.2vw,2rem);line-height:1.2;margin:.2em 0 .5em;text-wrap:balance}
h2{font-size:1.25rem;margin:0 0 .6em;display:flex;align-items:center;gap:.5em;flex-wrap:wrap}
h3{font-size:1rem;margin:.2em 0 .6em;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
h4{font-size:.95rem;margin:.6em 0 .3em}
section,header.hero{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px;margin:14px 0;min-width:0}
code{font-family:var(--mono);font-size:.86em;background:var(--surface2);padding:.05em .35em;border-radius:5px;word-break:break-word}
a{color:var(--accent)}
.muted,.hint{color:var(--muted)} .hint{font-size:.88rem;margin:.2em 0 .6em}
.eyebrow{color:var(--muted);font-size:.85rem;text-transform:uppercase;letter-spacing:.06em}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:6px 18px;margin:0}
.meta div{min-width:0}.meta dt{font-size:.75rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}.meta dd{margin:0;overflow-wrap:anywhere}
.meta.small{margin-bottom:10px}
.links{margin:.8em 0 0}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-top:14px}
.kpi{background:var(--surface2);border-radius:10px;padding:10px 12px}.kv{font-size:1.35rem;font-weight:650;font-variant-numeric:tabular-nums}.kl{font-size:.78rem;color:var(--muted)}
.kpi.pos .kv,.pos{color:var(--pos)} .kpi.neg .kv,.neg{color:var(--neg)}
.toc{position:sticky;top:0;z-index:5;display:flex;gap:6px;overflow-x:auto;padding:8px 2px;background:var(--bg);scrollbar-width:thin}
.toc a{white-space:nowrap;text-decoration:none;font-size:.85rem;padding:4px 10px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--text)}
.badge{display:inline-block;font-size:.7rem;font-weight:600;letter-spacing:.03em;padding:1px 8px;border-radius:999px;vertical-align:middle;text-transform:uppercase;white-space:nowrap}
.badge-extracted{color:var(--ext);background:var(--ext-bg)} .badge-inferred{color:var(--inf);background:var(--inf-bg);outline:1px dashed var(--inf)}
.badge-provider{color:var(--prv);background:var(--prv-bg)} .badge-factory{color:var(--fac);background:var(--fac-bg)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}
@media (max-width:760px){.two{grid-template-columns:1fr}}
.col{min-width:0}
.block{border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin:0 0 10px;background:var(--surface)}
.block.inferred{border-style:dashed;border-color:var(--inf);background:linear-gradient(0deg,var(--inf-bg),var(--inf-bg)) top/100% 3px no-repeat,var(--surface)}
.block.warn{border-color:var(--chg)}
.block h4{margin-top:0}
details>summary{cursor:pointer;font-weight:600}
.md{overflow-wrap:anywhere}.md pre{white-space:pre-wrap}
pre{font-family:var(--mono);font-size:.82rem;background:var(--surface2);padding:10px;border-radius:8px;overflow:auto;max-height:420px}
.empty{color:var(--muted);font-style:italic}
.chip{display:inline-block;font-size:.75rem;padding:0 7px;border-radius:999px;background:var(--surface2);border:1px solid var(--border);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
.legend{font-size:.82rem;color:var(--muted);display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
.lg{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:-6px}
.lg-added,.st-added .tm-x{background:var(--add-bg);border:1px solid var(--add)} .lg-modified{background:var(--chg-bg);border:1px solid var(--chg)}
.lg-renamed{background:var(--neu-bg);border:1px solid var(--neu)} .lg-deleted{background:var(--del-bg);border:1px solid var(--del)}
.treemap{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:14px}
.tm-mod{display:flex;flex-direction:column;flex-grow:0;flex-shrink:0;min-width:96px;background:var(--surface2);border-radius:8px;padding:3px}
.tm-ml{font-size:.75rem;font-weight:600;padding:1px 4px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm-files{display:flex;flex-direction:column;gap:2px;flex:1}
.tm-f{flex-basis:0;min-height:14px;border-radius:4px;border:1px solid var(--chg);background:var(--chg-bg);font-size:.7rem;overflow:hidden;padding:0 4px;display:flex;align-items:flex-start}
.tm-f span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm-f.st-added{border-color:var(--add);background:var(--add-bg)} .tm-f.st-deleted{border-color:var(--del);background:var(--del-bg)}
.tm-f.st-renamed,.tm-f.st-copied{border-color:var(--neu);background:var(--neu-bg)} .tm-more{border-style:dashed;border-color:var(--ctx);background:transparent}
.scroll{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:.88rem}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:top}
th{font-size:.75rem;color:var(--muted);text-transform:uppercase;letter-spacing:.03em}
.nowrap{white-space:nowrap}
.barcol{width:28%;min-width:80px}
.bar{display:inline-flex;width:100%;max-width:220px;height:8px;border-radius:4px;overflow:hidden;background:var(--surface2);vertical-align:middle}
.ba{background:var(--pos)}.bd{background:var(--neg)}
.tag{display:inline-block;font-size:.75rem;padding:0 6px;border-radius:5px;white-space:nowrap;margin:1px 0}
.tag-add{background:var(--add-bg);color:var(--add)}.tag-del{background:var(--del-bg);color:var(--del)}.tag-mod{background:var(--chg-bg);color:var(--chg)}
.method{font-family:var(--mono);font-size:.75rem;font-weight:700;padding:0 6px;border-radius:4px;background:var(--surface2)}
.m-get{color:var(--neu)}.m-post{color:var(--add)}.m-put,.m-patch{color:var(--chg)}.m-delete{color:var(--del)}
.ops{margin:0;padding-left:1em}.op{font-size:.78rem;color:var(--muted)}
figure.diagram{margin:0 0 16px;border:1px solid var(--border);border-radius:12px;overflow:hidden;background:var(--surface)}
figcaption{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--border);background:var(--surface2)}
.dtitle{font-weight:600}.dactions{margin-left:auto;display:flex;gap:8px;align-items:center}
.dactions a,.dactions button{font:inherit;font-size:.8rem;color:var(--accent);background:none;border:1px solid var(--border);border-radius:6px;padding:2px 8px;cursor:pointer;text-decoration:none}
details.full-graph{margin:-8px 0 16px}details.full-graph>summary{font-weight:400;font-size:.88rem;color:var(--accent);padding:4px 2px 8px}
figure.diagram .hint{padding:6px 12px 0;margin:0}
.dscroll{overflow:auto;padding:10px;max-height:78vh;-webkit-overflow-scrolling:touch}
.dscroll svg{display:block;max-width:none;height:auto}
figure.fit .dscroll svg{width:100%;max-width:100%}
.dl-svg text{font-family:var(--sans);fill:var(--text)}
.dl-t1{font-size:13px;font-weight:600}.dl-t2{font-size:11px;fill:var(--muted)!important}
.dl-node rect,.dl-node ellipse,.dl-node polygon{stroke-width:1.6;fill:var(--neu-bg);stroke:var(--neu)}
.dl-changed rect,.dl-changed ellipse,.dl-changed polygon{fill:var(--chg-bg);stroke:var(--chg)}
.dl-added rect,.dl-added ellipse,.dl-added polygon{fill:var(--add-bg);stroke:var(--add)}
.dl-deleted rect,.dl-deleted ellipse,.dl-deleted polygon{fill:var(--del-bg);stroke:var(--del)}
.dl-context rect,.dl-context ellipse,.dl-context polygon{fill:var(--ctx-bg);stroke:var(--ctx);stroke-dasharray:5 3}
.dl-db rect,.dl-db ellipse,.dl-db polygon{fill:var(--db-bg);stroke:var(--db)}
.dl-terminal rect,.dl-terminal ellipse,.dl-terminal polygon{fill:var(--term-bg);stroke:var(--term)}
.dl-edge{fill:none;stroke:var(--edge);stroke-width:1.5}.dl-edge-changed{stroke:var(--chg);stroke-width:2.2}
.dl-ah{fill:var(--edge)}.dl-ah-changed{fill:var(--chg)}
.dl-lifeline{fill:none;stroke:var(--ctx);stroke-width:1}
.dl-elabel{font-size:11.5px;paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round}
.dl-elabel-changed{font-weight:600;fill:var(--chg)!important}
.flowdesc{margin:.2em 0 .5em}
.refs{display:block;margin-top:3px;font-size:.8rem}.refs code{margin-right:4px}
.hl li{margin-bottom:4px}
.risks{list-style:none;padding:0;margin:0}
.risk{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--border)}.risk p{margin:.2em 0}
.sev{font-size:.72rem;font-weight:700;text-transform:uppercase;padding:1px 8px;border-radius:999px;white-space:nowrap}
.sev-high .sev{background:var(--del-bg);color:var(--del)}.sev-medium .sev{background:var(--chg-bg);color:var(--chg)}.sev-low .sev{background:var(--surface2);color:var(--muted)}
.res,.ci,.gate,.verdict{font-size:.75rem;font-weight:600;padding:1px 8px;border-radius:999px;white-space:nowrap;background:var(--surface2)}
.res-pass,.ci-success,.gate-pass,.v-approve{background:var(--add-bg);color:var(--add)}
.res-fail,.ci-failure,.gate-fail,.v-changes{background:var(--del-bg);color:var(--del)}
.ci-pending,.v-comment{background:var(--chg-bg);color:var(--chg)}
.facts{font-size:.88rem;margin:.6em 0 0}
details.round{border:1px solid var(--border);border-radius:10px;padding:8px 12px;margin:8px 0}
details.round summary{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.log{max-height:300px}
.ffilter{width:100%;font:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface2);color:var(--text);margin-bottom:8px}
.flist{list-style:none;margin:0;padding:0}
.frow{border-bottom:1px solid var(--border);padding:6px 0}
.fhead{display:grid;grid-template-columns:22px minmax(0,1fr) auto 90px;gap:8px;align-items:center}
@media (max-width:560px){.fhead{grid-template-columns:22px minmax(0,1fr) auto}.fhead .bar{display:none}}
.fpath{background:none;padding:0;overflow-wrap:anywhere}
.fstat{font-family:var(--mono);font-size:.8rem;white-space:nowrap}
.fsys,.fnote{margin:2px 0 0 30px;font-size:.82rem}
.st{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:5px;font-size:.72rem;font-weight:700;background:var(--chg-bg);color:var(--chg)}
.st-added{background:var(--add-bg);color:var(--add)}.st-deleted{background:var(--del-bg);color:var(--del)}.st-renamed,.st-copied{background:var(--neu-bg);color:var(--neu)}
details.diff{margin:4px 0 0 30px}details.diff summary{font-weight:400;font-size:.82rem;color:var(--accent)}
.dtable{font-family:var(--mono);font-size:.78rem;border-collapse:collapse;width:auto;min-width:100%}
.dtable td{border:0;padding:0 6px;white-space:pre;line-height:1.45}
.dtable .ln{color:var(--muted);text-align:right;user-select:none;width:1%}
.dtable .la{background:var(--add-bg)}.dtable .ld{background:var(--del-bg)}.dtable .hh td{color:var(--neu);background:var(--neu-bg);padding:2px 6px}
pre.kv{white-space:pre-wrap;overflow-wrap:anywhere}
/* Phones (390 px class): data tables become labelled rows; treemap labels wrap. Diagrams and diffs keep their own scroll. */
@media (max-width:560px){
  main{padding:10px}
  section,header.hero{padding:14px}
  table.stack thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  table.stack,table.stack tbody,table.stack tr,table.stack td{display:block;width:100%}
  table.stack tr{border-bottom:1px solid var(--border);padding:6px 0}
  table.stack td{border:0;padding:2px 0 2px 6.5em;position:relative;min-height:1.6em;overflow-wrap:anywhere}
  table.stack td::before{content:attr(data-label);position:absolute;left:0;top:3px;width:6em;font-size:.7rem;color:var(--muted);text-transform:uppercase;letter-spacing:.03em;overflow-wrap:anywhere}
  table.stack td:empty{display:none}
  table.stack td code{word-break:normal;overflow-wrap:anywhere}
  table.stack .barcol{width:100%}
  table.stack.mods td.barcol{display:none}
  .tm-mod{min-width:0;flex-basis:calc(50% - 2px)!important;min-height:140px!important}
  .tm-f{min-height:fit-content}
  .tm-f span,.tm-ml{white-space:normal;overflow-wrap:anywhere}
  .dactions{margin-left:0}
}
footer{color:var(--muted);font-size:.85rem;padding:10px 4px 30px}
.legend2{line-height:2}
`;

export const SCRIPT = `
(function(){
  document.querySelectorAll('.fit-btn').forEach(function(b){
    b.addEventListener('click',function(){
      var f=b.closest('figure');var on=!f.classList.contains('fit');
      f.classList.toggle('fit',on);b.setAttribute('aria-pressed',on?'true':'false');
    });
  });
  // On small screens a diagram starts in "fit" mode only if fitting keeps text legible
  // (shrinks it at most FIT_MAX_SHRINK times); wider ones keep their own scroll.
  var FIT_MAX_SHRINK=1.6;
  if (window.matchMedia && window.matchMedia('(max-width: 700px)').matches) {
    document.querySelectorAll('figure.diagram').forEach(function(f){
      var s=f.querySelector('svg'); var box=f.querySelector('.dscroll'); if(s && s.viewBox && box && s.viewBox.baseVal.width <= Math.max(box.clientWidth,320) * FIT_MAX_SHRINK){ f.classList.add('fit'); var b=f.querySelector('.fit-btn'); if(b) b.setAttribute('aria-pressed','true'); }
    });
  }
  var input=document.querySelector('.ffilter');
  if(input){input.addEventListener('input',function(){
    var q=input.value.trim().toLowerCase();
    document.querySelectorAll('.frow').forEach(function(r){ r.style.display = !q || r.getAttribute('data-path').indexOf(q)>=0 ? '' : 'none'; });
  });}
})();
`;
