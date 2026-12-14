(() => {
  'use strict';

  const G2B_HOSTS = new Set(['g2b.go.kr', 'www.g2b.go.kr']);
  const TABLES = 'table,[role="table"],[role="grid"],[role="treegrid"]';
  const ROWS = 'tr,[role="row"]';
  const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"],[role="tab"][aria-selected="true"],[aria-current="page"],caption';
  const STATUSES = '[role="status"],[aria-live="polite"],[aria-live="assertive"]';
  const CELL_ROLES = new Set(['cell', 'gridcell', 'rowheader', 'columnheader']);
  const NOTICE_LABELS = new Set(['공고번호', '입찰공고번호']);
  const COMBINED_LABELS = new Set(['공고번호차수', '입찰공고번호차수', '공고번호및차수', '입찰공고번호및차수']);
  const REVISION_LABELS = new Set(['공고차수', '입찰공고차수', '공식차수', '공식공고차수']);
  const TITLE_LABELS = new Set(['공고명', '입찰공고명', '입찰건명']);
  const EMPTY_LABELS = new Set(['조회된데이터가없습니다', '조회된내역이없습니다', '조회결과가없습니다', '데이터가없습니다', '조회된자료가없습니다', '검색결과가없습니다']);
  const LOADING_LABELS = new Set(['조회중', '조회중입니다', '로딩중', '데이터를불러오는중입니다', '처리중입니다']);

  function displayText(value = '') {
    return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  }

  function label(value) {
    return displayText(value).replace(/[\s()[\]./·:–\-]/g, '');
  }

  function visibleText(element) {
    return displayText(element.innerText ?? element.textContent ?? '');
  }

  function isVisible(element) {
    const view = element.ownerDocument.defaultView;
    for (let current = element; current; current = current.parentElement) {
      if (current.hidden || current.hasAttribute('inert') || current.getAttribute('aria-hidden') === 'true') return false;
      const style = view.getComputedStyle(current);
      if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility)) return false;
    }
    return element.getClientRects().length > 0;
  }

  function isScreenName(value) {
    return label(value) === '나의투찰내역';
  }

  function hasScreenMarker(page) {
    if (page.title.split(/[|>–—-]/u).some(isScreenName)) return true;
    return [...page.querySelectorAll(HEADINGS)].some(element => isVisible(element) && isScreenName(visibleText(element)));
  }

  function collectScreenDocuments(page) {
    const origin = page.location.origin;
    const pending = [{document: page, parentHasMarker: false}];
    const screens = [];
    for (const {document, parentHasMarker} of pending) {
      const hasMarker = parentHasMarker || hasScreenMarker(document);
      if (hasMarker) screens.push(document);
      for (const frame of document.querySelectorAll('iframe,frame')) {
        if (!isVisible(frame)) continue;
        const nested = frame.contentDocument;
        if (nested?.location?.origin === origin) pending.push({document: nested, parentHasMarker: hasMarker});
      }
    }
    return screens;
  }

  function hasStatus(elements, labels) {
    return [...elements].some(element => isVisible(element) && labels.has(label(visibleText(element))));
  }

  function readTableRows(table) {
    return [...table.querySelectorAll(ROWS)].filter(row => row.closest(TABLES) === table && isVisible(row));
  }

  function getCells(row) {
    const cells = new Map();
    let nextColumn = 1;
    for (const element of row.children) {
      const role = element.getAttribute('role');
      if (!['TD', 'TH'].includes(element.tagName) && !CELL_ROLES.has(role)) continue;

      const explicitColumn = Number(element.getAttribute('aria-colindex'));
      const column = explicitColumn > 0 ? explicitColumn : nextColumn;
      const columnSpan = Number(element.getAttribute('aria-colspan') ?? element.getAttribute('colspan'));
      nextColumn = column + Math.max(columnSpan, 1);
      if (isVisible(element)) cells.set(column, element);
    }
    return cells;
  }

  function identifyTable(table) {
    const rows = readTableRows(table);
    for (const [index, row] of rows.entries()) {
      const columns = {};
      for (const [column, cell] of getCells(row)) {
        if (cell.tagName !== 'TH' && cell.getAttribute('role') !== 'columnheader') continue;
        const header = label(visibleText(cell));
        if (NOTICE_LABELS.has(header) || COMBINED_LABELS.has(header)) {
          // A repeated notice-number header leaves the mapping ambiguous.
          columns.notice = columns.notice === undefined ? column : null;
          columns.combined = COMBINED_LABELS.has(header);
        }
        if (REVISION_LABELS.has(header)) columns.revision = columns.revision === undefined ? column : null;
        if (TITLE_LABELS.has(header)) columns.title = columns.title === undefined ? column : null;
      }
      if (columns.notice) return {table, columns, rows: rows.slice(index + 1)};
    }
    return null;
  }

  function validNotice(value) {
    return /^[a-z0-9]{1,32}$/i.test(value) && /[0-9]/.test(value);
  }

  function readNotice(value, combined) {
    if (validNotice(value)) return {noticeNumber: value};

    const pair = value.match(/^([a-z0-9]+)\s*(?:[-/]\s*([0-9]{3})|\(\s*([0-9]{3})\s*\))$/i);
    if (!pair) return null;
    const [, noticeNumber, separatedRevision, parenthesizedRevision] = pair;
    const knownG2bNumber = /^(?:R[0-9]{2}[A-Z]{2}[0-9]+|[0-9]{8,16})$/i.test(noticeNumber);
    if (!validNotice(noticeNumber) || (!combined && !knownG2bNumber)) return null;

    return {noticeNumber, officialRevision: separatedRevision ?? parenthesizedRevision};
  }

  function collectCandidates({rows, columns}) {
    const unique = new Map();
    let skipped = 0;
    for (const row of rows) {
      const cells = getCells(row);
      if (hasStatus(cells.values(), EMPTY_LABELS) || hasStatus(cells.values(), LOADING_LABELS)) continue;
      if ([...cells.values()].some(cell => cell.getAttribute('role') === 'columnheader' || cell.getAttribute('scope') === 'col')) continue;
      const noticeCell = cells.get(columns.notice);
      const candidate = noticeCell ? readNotice(visibleText(noticeCell), columns.combined) : null;
      if (!candidate) {
        skipped += 1;
        continue;
      }

      const revisionCell = cells.get(columns.revision);
      if (revisionCell) {
        const revision = visibleText(revisionCell);
        if (/^[0-9]{3}$/.test(revision)) {
          if (candidate.officialRevision && candidate.officialRevision !== revision) delete candidate.officialRevision;
          else candidate.officialRevision = revision;
        }
      }
      const titleCell = cells.get(columns.title);
      if (titleCell) {
        const title = visibleText(titleCell);
        if (title) candidate.title = title;
      }

      const key = JSON.stringify([candidate.noticeNumber, candidate.officialRevision]);
      if (!unique.has(key) || !unique.get(key).title) unique.set(key, candidate);
    }
    const candidates = [...unique.values()];
    return {status: candidates.length ? 'READY' : skipped ? 'UNSUPPORTED' : 'EMPTY', candidates, skipped};
  }

  function scanPage(page) {
    const result = status => ({status, candidates: [], skipped: 0});
    if (page.location.protocol !== 'https:' || !G2B_HOSTS.has(page.location.host)) return result('WRONG_PAGE');

    const screens = collectScreenDocuments(page);
    if (screens.length === 0) return result('WRONG_PAGE');

    const statuses = screens.flatMap(screen => [...screen.querySelectorAll(STATUSES)]);
    const tables = screens.flatMap(screen => [...screen.querySelectorAll(TABLES)]).filter(isVisible).map(identifyTable).filter(Boolean);
    if (hasStatus(statuses, LOADING_LABELS) || tables.some(({table}) => table.closest('[aria-busy="true"]'))) {
      return result('LOADING');
    }
    if (tables.length === 0 && hasStatus(statuses, EMPTY_LABELS)) return result('EMPTY');
    if (tables.length !== 1) return result('UNSUPPORTED');
    const [table] = tables;
    if (table.rows.some(row => hasStatus(getCells(row).values(), LOADING_LABELS))) return result('LOADING');
    return collectCandidates(table);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {scanPage};
    return undefined;
  }

  return scanPage(document);
})();
