import {test} from 'node:test';
import assert from 'node:assert/strict';
import {english} from '../public/i18n.js';
import en from '../public/en.js';

test('translate navigation, graph tabs, placeholders and versioned model names',()=>{
  assert.equal(english('  配置中心 '),'  Settings ');
  assert.deepEqual(['目录结构','文件关系','符号关系'].map(english),['Directory tree','File links','Symbol links']);
  assert.equal(english('描述本次需要修改的业务行为'),'Describe the business change');
  assert.equal(english('十一模型 · v6'),'Eleven models · v6');
  assert.equal(english('七模型 · v9'),'Seven models · v9');
  for(const [key,value] of Object.entries(en))assert.ok(value.trim(),key);
});

test('retain identifiers and counts, leave unrecognized business text intact',()=>{
  assert.equal(english('246个节点 · 80条关系'),'246 Nodes · 80 Relations');
  assert.equal(english('Account · post · 执行流程'),'Account · post · Execution flow');
  for(const text of ['账户资金冻结，规则：余额不足。','支付清算：配置中心，账户资金冻结。','Repo.java','constructor',''])assert.equal(english(text),text);
});
