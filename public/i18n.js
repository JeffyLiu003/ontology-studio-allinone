import en from './en.js';

const key='ontology-ui-language';
const attributes=['title','placeholder','aria-label','alt'];
const skip='script,style,pre,code,.job-event span,[contenteditable],[translate="no"],.source-code,.project-avatar,[data-folder-path]';
const original=new WeakMap();
const chinese=/[一-鿿]/;

// Match complete UI phrases, never translate an unknown name one character at a time.
export function english(text){
  if(!chinese.test(text))return text;
  const key=text.trim();
  if(Object.hasOwn(en,key))return text.replace(key,()=>en[key]);
  if(text.match(/[一-鿿]+/g).some(part=>!Object.hasOwn(en,part)))return text;
  return text.replace(/[一-鿿]+/g,(part,i)=>{
    const value=en[part];
    if(!value)return part;
    const before=text[i-1]||'',after=text[i+part.length]||'';
    return (/[a-zA-Z0-9]/.test(before)?' ':'')+value+(/[a-zA-Z0-9]/.test(after)?' ':'');
  }).replace(/([a-zA-Z0-9])，/g,'$1, ').replace(/[、，]/g,', ').replace(/。/g,'. ').replace(/；/g,'. ').replace(/：/g,': ').replace(/（/g,' (').replace(/）/g,')').replace(/？/g,'?').replace(/ +([,.:])/g,'$1');
}

export function installLanguage(){
  const button=document.getElementById('language-toggle');
  let active=false;
  try{active=localStorage.getItem(key)==='en'}catch{}
  function localize(node,attr){
    const value=attr?node.getAttribute(attr):node.data;
    if(!value)return;
    const prev=original.get(node)?.[attr];
    const source=prev?.translated===value?prev.source:value;
    if(!chinese.test(source))return;
    const translated=active?english(source):source;
    if(translated===value)return;
    if(!original.has(node))original.set(node,Object.create(null));
    original.get(node)[attr]={source,translated};
    if(attr)node.setAttribute(attr,translated);
    else node.data=translated;
  }
  function visit(node){
    if(node.nodeType===3){localize(node);return}
    if(node.nodeType!==1||node.matches(skip))return;
    for(const attr of attributes)if(node.hasAttribute(attr))localize(node,attr);
    if(node.matches("textarea"))return;
    for(const child of node.childNodes)visit(child);
  }
  // New views, dialogs and async status updates share the same catalog. Never recreate
  // controls or graph instances on a language change.
  const observer=new MutationObserver(records=>{
    for(const record of records){
      const parent=record.target.nodeType===3?record.target.parentElement:record.target;
      if(!parent?.isConnected||parent.closest(skip))continue;
      if(record.type!=='attributes'&&parent.closest("textarea"))continue;
      if(record.type==='attributes')localize(parent,record.attributeName);
      else if(record.type==='characterData')localize(record.target);
      else for(const child of record.addedNodes)visit(child);
    }
  });
  function apply(){
    observer.disconnect();
    document.documentElement.lang=active?'en':'zh-CN';
    button.querySelector('span').textContent=active?'中文':'English';
    button.title=active?'Switch to Chinese':'切换到英文';
    button.setAttribute('aria-label',button.title);
    visit(document.querySelector('title'));
    visit(document.body);
    if(active)observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributeFilter:attributes});
  }
  button.onclick=()=>{
    active=!active;
    try{localStorage.setItem(key,active?'en':'zh-CN')}catch{}
    apply();
  };
  apply();
}
