// Search terms are independent of repository names, module names and model IDs.
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const synonyms=[
  '支付 付款 payment pay','清算 结算 settle settlement clearing','退汇 returnpayment','冲正 reverse reversal',
  '退款 refund','指令 instruction order 订单','批量 batch bulk','审批 approve approval','拒绝 reject denied',
  '冻结 freeze hold block','账户 账号 account','利息 计息 interest accrual accrue','利率 rate','贷款 loan','还款 repay repayment','汇率 fxrate exchange','信用卡 card','金额 amount','币种 currency',
  '额度 limit','余额 balance','分期 installment','派发 发送 下发 dispatch send','筛查 screening screen',
  '授权 authorize authorization','状态 status state','重试 retry','失败 failure failed exception',
  '幂等 idempotency idempotent','过账 posting postpayment','事务 transaction transactional','隔离 isolation requires_new',
  '风控 risk fraud','客户 customer','报表 report','对账 reconciliation','映射 mapping','精度 scale precision','计算 计算器 calculator calculate','计划 schedule'
].map(s=>s.split(' '));
const stop=new Set('进行 需要 如何 这些 一个 以及 请问 增加 处理 支持 其他 其余 可以 哪些'.split(' '));
export function termsFor(query){
  const text=query.toLowerCase().slice(0,1000);
  const parts=[...segmenter.segment(text)].filter(t=>t.isWordLike&&t.segment.length>=2&&!stop.has(t.segment)).map(t=>t.segment);
  const groups=synonyms.filter(group=>group.some(t=>/[\u4e00-\u9fff]/.test(t)?text.includes(t):parts.includes(t)));
  const words=[...new Set([...(text.length<=50?[text.trim()]:[]),...parts])].filter(t=>t&&!groups.some(g=>g.includes(t)));
  return [...groups,...words.map(t=>[t])].slice(0,30);
}

export function relevance(n,groups){
  const label=(n.label||n.name||'').toLowerCase();
  const key=[n.id,n.alias,n.endpoint?.path,n.qualifiedName,n.symbol].filter(Boolean).join(' ').toLowerCase();
  const details=[n.description,n.expression,n.outcome?.code,n.outcome?.exception,
    ...(n.implementationFacts||[]).map(x=>x.symbol+' '+(x.transaction?.propagation||''))].join(' ').toLowerCase();
  const path=(n.evidence?.[0]?.path||n.filePath||'').toLowerCase();
  const reasons=[];let score=0;
  for(const group of groups){
    let best=0,reason='';
    for(const t of group){
      const weight=label===t?22:label.includes(t)?10:key.includes(t)?7:details.includes(t)?4:path.includes(t)?1:0;
      if(weight>best){best=weight;reason=t}
    }
    if(best){score+=best;reasons.push(reason)}
  }
  if(groups.length>1 && ['Field','State','Implementation','Domain'].includes(n.type))score*=0.35;
  if(reasons.length>1)score+=3*(reasons.length-1);
  if(score && ['M2','M3'].includes(n.type))score+=2;
  if(score && n.reviewStatus==='confirmed')score+=2;
  return {score,reasons};
}
