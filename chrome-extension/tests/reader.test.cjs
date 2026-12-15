const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const {createContext, runInContext} = require('node:vm');
const {scanPage} = require('../extension/read-bids.js');

class Element {
  constructor(tag, attributes, children) {
    this.tagName = tag.toUpperCase();
    this.attributes = attributes;
    this.children = children.filter(child => child instanceof Element);
    this.text = children.filter(child => typeof child === 'string').join('');
    this.hidden = this.hasAttribute('hidden');
    for (const child of this.children) child.parentElement = this;
  }

  get innerText() {
    return this.text + this.children.filter(child => !child.hidden).map(child => child.innerText).join('');
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  getClientRects() {
    return this.attributes.display === 'contents' ? [] : [{}];
  }

  matches(selectors) {
    return selectors.split(',').some(selector => {
      const tag = selector.split('[')[0];
      const attributes = [...selector.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
      return (!tag || this.tagName === tag.toUpperCase()) && attributes.every(([, name, value]) =>
        value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value
      );
    });
  }

  closest(selectors) {
    if (this.matches(selectors)) return this;
    return this.parentElement?.closest(selectors) ?? null;
  }

  querySelectorAll(selectors) {
    return this.children.flatMap(child => [
      ...(child.matches(selectors) ? [child] : []),
      ...child.querySelectorAll(selectors),
    ]);
  }
}

function element(tag, attributes = {}, ...children) {
  return new Element(tag, attributes, children);
}

function createPage(children, {url = 'https://www.g2b.go.kr/', title = '나라장터'} = {}) {
  const root = element('body', {}, ...children);
  const page = {
    location: new URL(url),
    title,
    body: root,
    defaultView: {
      getComputedStyle(node) {
        return {display: node.attributes.display ?? 'block', visibility: node.attributes.visibility ?? 'visible'};
      },
    },
    querySelectorAll: selectors => root.querySelectorAll(selectors),
  };
  root.ownerDocument = page;
  for (const child of root.children) assignDocument(child, page);
  return page;
}

function assignDocument(node, page) {
  node.ownerDocument = page;
  for (const child of node.children) assignDocument(child, page);
}

function heading(text = '나의 투찰 내역', attributes = {}) {
  return element('h1', attributes, text);
}

function table(headers, dataRows, attributes = {}) {
  return element('table', attributes,
    element('thead', {}, element('tr', {}, ...headers.map(text => element('th', {}, text)))),
    element('tbody', {}, ...dataRows),
  );
}

function row(values, attributes = {}) {
  return element('tr', attributes, ...values.map(value =>
    typeof value === 'string' ? element('td', {}, value) : value
  ));
}

test('reads labeled fields only, handles reordered HTML columns and keeps leading zeroes', () => {
  const bids = table(['입찰공고명', '메모', '공고차수', '입찰 공고 번호'], [
    row(['데이터베이스 구축', '개인정보', '000', 'R26BK01234567']),
    row(['정보시스템 운영', '무관한 값', '001', '002026000115']),
    row(['중복 행', '무관한 값', '000', 'R26BK01234567']),
    row(['다른 차수', '', '002', 'R26BK01234567']),
  ]);

  assert.deepEqual(scanPage(createPage([heading(), bids])), {
    status: 'READY',
    candidates: [
      {noticeNumber: 'R26BK01234567', officialRevision: '000', title: '데이터베이스 구축'},
      {noticeNumber: '002026000115', officialRevision: '001', title: '정보시스템 운영'},
      {noticeNumber: 'R26BK01234567', officialRevision: '002', title: '다른 차수'},
    ],
    skipped: 0,
  });
});

test('normalizes labeled revisions and omits rows with contradictory or malformed revisions', () => {
  const bids = table(['입찰공고번호 (차수)', '입찰회차', '입찰공고차수'], [
    row(['R26BK01234567-000', '999', '']),
    row(['002026000115 (002)', '999', '003']),
    row(['R26BK07654321', '008', '']),
    row(['읽을 수 없는 값', '005', '005']),
    row(['R26BK01111111', '999', '2']),
    row(['R26BK02222222', '999', '02']),
    row(['R26BK03333333', '999', '002차']),
    row(['R26BK04444444', '999', '차수 002']),
    row(['R26BK05555555 (2차)', '999', '02']),
    row(['R26BK06666666', '999', '2 또는 3']),
  ]);
  assert.deepEqual(scanPage(createPage([heading(), bids], {title: '나라장터 | 나의투찰내역'})), {
    status: 'READY',
    candidates: [
      {noticeNumber: 'R26BK01234567', officialRevision: '000'},
      {noticeNumber: 'R26BK07654321'},
      {noticeNumber: 'R26BK01111111', officialRevision: '002'},
      {noticeNumber: 'R26BK02222222', officialRevision: '002'},
      {noticeNumber: 'R26BK03333333', officialRevision: '002'},
      {noticeNumber: 'R26BK04444444', officialRevision: '002'},
      {noticeNumber: 'R26BK05555555', officialRevision: '002'},
    ],
    skipped: 3,
    skippedRevisions: 2,
  });
});

test('keeps HTML header and body spans in logical columns and rejects a revision as a notice number', () => {
  const bids = element('table', {},
    element('thead', {},
      row([element('th', {rowspan: '2'}, '업체 구분'), element('th', {colspan: '2'}, '입찰 정보')]),
      row([element('th', {}, '공고번호'), element('th', {}, '공고차수')]),
    ),
    element('tbody', {},
      row([element('td', {rowspan: '0'}, '참여'), 'R26BK01234567', '001']),
      row(['R26BK07654321', '002']),
      row(['002', '003']),
    ),
    element('tbody', {}, row(['별도 묶음', 'R26BK03333333', '004'])),
  );
  assert.deepEqual(scanPage(createPage([heading(), bids])), {
    status: 'READY', candidates: [
      {noticeNumber: 'R26BK01234567', officialRevision: '001'},
      {noticeNumber: 'R26BK07654321', officialRevision: '002'},
      {noticeNumber: 'R26BK03333333', officialRevision: '004'},
    ], skipped: 1,
  });
});

test('respects ARIA spans and explicit row indexes in sparse grids', () => {
  const cell = (role, text, attributes = {}) => element('div', {role, ...attributes}, text);
  const grid = element('div', {role: 'grid'},
    element('div', {role: 'row', 'aria-rowindex': '1'},
      cell('columnheader', '업체'), cell('columnheader', '공고번호'), cell('columnheader', '공고차수'),
    ),
    element('div', {role: 'row', 'aria-rowindex': '5'},
      cell('gridcell', '투찰', {'aria-rowspan': '4'}), cell('gridcell', 'R26BK01111111'), cell('gridcell', '001'),
    ),
    element('div', {role: 'row', 'aria-rowindex': '8', display: 'contents'},
      cell('gridcell', 'R26BK02222222'), cell('gridcell', '002'),
    ),
    element('div', {role: 'row', 'aria-rowindex': '10'},
      cell('gridcell', '투찰'), cell('gridcell', 'R26BK03333333'), cell('gridcell', '003'),
    ),
  );
  assert.deepEqual(scanPage(createPage([heading(), grid])), {
    status: 'READY', candidates: [
      {noticeNumber: 'R26BK01111111', officialRevision: '001'},
      {noticeNumber: 'R26BK02222222', officialRevision: '002'},
      {noticeNumber: 'R26BK03333333', officialRevision: '003'},
    ], skipped: 0,
  });
});

test('scopes bid tables and loading or empty statuses to the recognized region', () => {
  const interest = table(['공고번호'], [row(['R26BK07654321'])]);
  const adjacent = element('aside', {}, heading('관심 공고'), interest);
  const preparing = element('main', {}, heading(), '투찰 목록 준비 중');
  assert.equal(scanPage(createPage([preparing, adjacent])).status, 'UNSUPPORTED');
  assert.equal(scanPage(createPage([heading(), heading('관심 공고'), interest])).status, 'UNSUPPORTED');
  assert.equal(scanPage(createPage([interest], {title: '나라장터 | 나의투찰내역'})).status, 'UNSUPPORTED');
  const unrelatedNoticeTitle = table(['공고번호'], [row([element('td', {}, heading())])]);
  assert.equal(scanPage(createPage([unrelatedNoticeTitle, interest])).status, 'WRONG_PAGE');

  const tab = element('div', {role: 'tab', 'aria-selected': 'true', 'aria-controls': 'my-bids'}, '나의투찰내역');
  const pane = element('section', {id: 'my-bids', role: 'tabpanel'},
    element('span', {role: 'status'}, '조회된 투찰 내역이 없습니다.'));
  assert.equal(scanPage(createPage([tab, pane, adjacent])).status, 'EMPTY');
});

test('a result heading, nested section and a row header in tbody preserve the selected bid', () => {
  const bids = () => table(['공고명', '입찰공고번호', '공고차수'], [
    row([element('th', {}, 'DB 구축'), 'R26BK00123456', '002']),
  ]);
  const result = () => element('h2', {}, '조회 결과');
  for (const content of [
    [heading(), bids()],
    [element('main', {}, heading(), result(), bids())],
    [element('main', {}, heading(), element('section', {}, bids()))],
    [element('main', {}, heading(), element('section', {'aria-labelledby': 'results'},
      element('h2', {id: 'results'}, '조회 결과'), bids()))],
    [element('div', {role: 'tab', 'aria-selected': 'true', 'aria-controls': 'mine'}, '나의투찰내역'),
      element('section', {id: 'mine', role: 'tabpanel'}, result(), bids())],
  ]) {
    assert.deepEqual(scanPage(createPage(content)).candidates,
      [{noticeNumber: 'R26BK00123456', title: 'DB 구축', officialRevision: '002'}]);
  }
});

test('unrelated regions, a sibling screen and a hidden document cannot supply candidates', () => {
  const other = () => table(['공고번호'], [row(['R26BK07654321'])]);
  for (const content of [
    element('section', {'aria-label': '관심 공고'}, other()),
    element('section', {}, element('h2', {}, '관심 공고'), other()),
    element('aside', {}, other()),
    element('section', {}, element('div', {role: 'dialog'}, other())),
    table(['공고번호'], [row(['R26BK07654321'])], {'aria-label': '관심 공고'}),
    element('table', {}, element('caption', {}, '관심 공고'),
      element('thead', {}, row([element('th', {}, '공고번호')])), element('tbody', {}, row(['R26BK07654321']))),
  ]) {
    const page = createPage([element('main', {}, heading(), content)]);
    assert.equal(scanPage(page).status, 'UNSUPPORTED');
  }
  assert.equal(scanPage(createPage([heading(), heading('조회 결과'), other()])).status, 'UNSUPPORTED');
  const page = createPage([heading(), other()]);
  page.visibilityState = 'hidden';
  assert.equal(scanPage(page).status, 'WRONG_PAGE');
});

test('does not guess columns when header and body use unrelated tables or have duplicate labels', () => {
  const headerOnly = table(['공고번호', '공고차수'], []);
  const bodyOnly = element('table', {}, element('tbody', {}, row(['R26BK01111111', '002'])));
  assert.equal(scanPage(createPage([heading(), headerOnly, bodyOnly])).status, 'UNSUPPORTED');
  const ambiguous = table(['공고번호', '공고번호', '공고차수'], [row(['R26BK01111111', 'R26BK02222222', '002'])]);
  assert.equal(scanPage(createPage([heading(), ambiguous])).status, 'UNSUPPORTED');
});

test('uses ARIA column positions and skips a row whose known revision is hidden', () => {
  const roleCell = (role, index, text, attributes = {}) =>
    element('div', {role, 'aria-colindex': String(index), ...attributes}, text);
  const visibleBid = element('div', {role: 'row'},
    roleCell('gridcell', 4, '004', {'aria-hidden': 'true'}),
    roleCell('gridcell', 6, 'R26BK01111111'),
  );
  const hiddenBid = element('div', {role: 'row', display: 'none'}, roleCell('gridcell', 6, 'R26BK02222222'));
  const bidWithoutRevision = element('div', {role: 'row'}, roleCell('gridcell', 4, ''), roleCell('gridcell', 6, 'R26BK03333333'));
  const grid = element('div', {role: 'grid'},
    element('div', {role: 'rowgroup'}, element('div', {role: 'row'},
      roleCell('columnheader', 4, '공고차수'), roleCell('columnheader', 6, '공고번호')
    )),
    element('div', {role: 'rowgroup'}, visibleBid, hiddenBid, bidWithoutRevision),
  );
  const activeTab = element('div', {role: 'tab', 'aria-selected': 'true'}, '나의투찰내역');

  assert.deepEqual(scanPage(createPage([activeTab, grid])), {
    status: 'READY', candidates: [{noticeNumber: 'R26BK03333333'}], skipped: 1, skippedRevisions: 1,
  });
});

test('does not accept a different origin, an insecure URL or a different G2B screen', () => {
  const bids = table(['공고번호'], [row(['R26BK01234567'])]);
  for (const url of ['https://www.g2b.go.kr.example.com/', 'http://www.g2b.go.kr/', 'https://www.g2b.go.kr:8080/']) {
    assert.equal(scanPage(createPage([heading(), bids], {url})).status, 'WRONG_PAGE');
  }
  assert.deepEqual(scanPage(createPage([
    heading('입찰 공고 검색'),
    heading('나의투찰내역', {hidden: ''}),
    element('a', {}, '나의투찰내역'),
    bids,
  ])), {status: 'WRONG_PAGE', candidates: [], skipped: 0});
});

test('distinguishes empty, loading and unsupported layouts', () => {
  const status = text => element('span', {role: 'status'}, text);
  assert.equal(scanPage(createPage([heading(), status('조회 결과가 없습니다.')])).status, 'EMPTY');
  assert.equal(scanPage(createPage([heading(), table(['공고번호'], [])])).status, 'EMPTY');
  assert.equal(scanPage(createPage([heading(), status('조회 중입니다.')])).status, 'LOADING');
  assert.equal(scanPage(createPage([heading(), table(['공고번호'], [row(['R26BK01234567'])], {'aria-busy': 'true'})])).status, 'LOADING');
  assert.equal(scanPage(createPage([heading(), table(['공고번호'], [row(['로딩 중…'])])])).status, 'LOADING');
  assert.equal(scanPage(createPage([heading(), table(['번호'], [row(['R26BK01234567'])])])).status, 'UNSUPPORTED');
  assert.deepEqual(scanPage(createPage([heading(), table(['공고번호'], [row(['---'])])])), {
    status: 'UNSUPPORTED', candidates: [], skipped: 1,
  });
});

test('refuses to merge data from multiple visible grids with matching headers', () => {
  assert.deepEqual(scanPage(createPage([
    heading(),
    table(['공고번호'], [row(['R26BK01111111'])]),
    table(['공고번호'], [row(['R26BK02222222'])]),
  ])), {status: 'UNSUPPORTED', candidates: [], skipped: 0});
});

test('uses a visible same-origin frame and ignores hidden or different-origin frames', () => {
  const frame = element('iframe');
  frame.contentDocument = createPage([table(['공고번호'], [row(['R26BK01111111'])])]);
  const hiddenFrame = element('iframe', {'aria-hidden': 'true'});
  hiddenFrame.contentDocument = createPage([heading(), table(['공고번호'], [row(['R26BK02222222'])])]);
  const foreignFrame = element('iframe');
  foreignFrame.contentDocument = {
    location: new URL('https://g2b.go.kr/'),
    querySelectorAll() { throw new Error('A different origin must not be inspected'); },
  };
  const page = createPage([heading(), hiddenFrame, foreignFrame, frame]);

  assert.deepEqual(scanPage(page), {
    status: 'READY', candidates: [{noticeNumber: 'R26BK01111111'}], skipped: 0,
  });
  assert.equal(scanPage(createPage([heading(), frame, table(['공고번호'], [row(['R26BK03333333'])])])).status, 'UNSUPPORTED');
  assert.equal(scanPage(createPage([frame])).status, 'WRONG_PAGE');
  frame.contentDocument = createPage([heading(), table(['공고번호'], [])]);
  assert.equal(scanPage(createPage([frame])).status, 'EMPTY');
});

test('the Chrome-injected script returns its result directly', () => {
  const source = readFileSync(require.resolve('../extension/read-bids.js'), 'utf8');
  const makePage = () => createPage([heading(), table(['공고번호'], [row(['R26BK01234567-001'])])], {url: 'https://g2b.go.kr/'});
  const context = createContext({document: makePage()});
  const result = runInContext(source, context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    status: 'READY', candidates: [{noticeNumber: 'R26BK01234567', officialRevision: '001'}], skipped: 0, viewContext: '1',
  });
  assert.equal(runInContext(source, context).viewContext, result.viewContext);
  context.document = makePage();
  assert.notEqual(runInContext(source, context).viewContext, result.viewContext);
});
