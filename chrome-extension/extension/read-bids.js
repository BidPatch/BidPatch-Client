(() => {
  'use strict';

  const G2B_HOSTS = new Set(['g2b.go.kr', 'www.g2b.go.kr']);
  const TABLES = 'table,[role="table"],[role="grid"],[role="treegrid"]';
  const ROWS = 'tr,[role="row"]';
  const ROW_GROUPS = 'thead,tbody,tfoot,[role="rowgroup"]';
  const REGIONS = 'main,section,article,aside,nav,fieldset,[role="region"],[role="tabpanel"],[role="dialog"]';
  const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"],[role="tab"][aria-selected="true"],[aria-current="page"],caption';
  const STATUSES = '[role="status"],[aria-live="polite"],[aria-live="assertive"]';
  const FRAMES = 'iframe,frame';
  const CELL_ROLES = new Set(['cell', 'gridcell', 'rowheader', 'columnheader']);
  const NOTICE_LABELS = new Set(['공고번호', '입찰공고번호']);
  const COMBINED_LABELS = new Set(['공고번호차수', '입찰공고번호차수', '공고번호및차수', '입찰공고번호및차수']);
  const REVISION_LABELS = new Set(['공고차수', '입찰공고차수', '공식차수', '공식공고차수']);
  const TITLE_LABELS = new Set(['공고명', '입찰공고명', '입찰건명']);
  const RESULT_LABELS = new Set([
    '조회결과', '검색결과', '투찰내역', '투찰목록', '투찰내역목록', '나의투찰내역',
    '투찰내역조회결과', '나의투찰내역조회결과', '나의투찰내역목록',
  ]);
  const EMPTY_LABELS = new Set(['조회된데이터가없습니다', '조회된내역이없습니다', '조회결과가없습니다', '데이터가없습니다', '조회된자료가없습니다', '검색결과가없습니다', '조회된투찰내역이없습니다']);
  const LOADING_LABELS = new Set(['조회중', '조회중입니다', '로딩중', '데이터를불러오는중입니다', '처리중입니다']);

  function displayText(value = '') {
    return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  }

  function label(value) {
    return displayText(value).replace(/[\s()[\]./·:–-]/g, '');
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
    return element.getClientRects().length > 0 ||
      (view.getComputedStyle(element).display === 'contents' && [...element.children].some(isVisible));
  }

  function isScreenName(value) {
    return label(value) === '나의투찰내역';
  }

  function scopesFor(document, inherited) {
    const markers = [...document.querySelectorAll(HEADINGS)].filter(marker =>
      (marker.tagName === 'CAPTION' || !marker.closest(TABLES)) && isVisible(marker) && isScreenName(visibleText(marker))
    );
    if (markers.length === 0) {
      const titleMatches = document.title.split(/[|>–—-]/u).some(isScreenName);
      // A window title can identify the page but cannot identify its results table.
      return {identified: inherited || titleMatches, scopes: inherited && document.body ? [{root: document.body}] : []};
    }

    const scopes = [];
    for (const marker of markers) {
      const controls = marker.getAttribute('aria-controls');
      if (controls) {
        const controlled = [...document.querySelectorAll('[id]')].filter(node => node.getAttribute('id') === controls);
        if (controlled.length === 1 && controlled[0] !== document.body && isVisible(controlled[0])) {
          scopes.push({root: controlled[0]});
        }
        continue;
      }
      if (marker.tagName === 'CAPTION') {
        const table = marker.closest(TABLES);
        if (table) scopes.push({root: table});
        continue;
      }
      const root = marker.closest(REGIONS) ?? marker.parentElement;
      if (root) scopes.push({root, marker});
    }
    return {identified: true, scopes};
  }

  function hasMatchingLabel(node) {
    const names = [node.getAttribute('aria-label')];
    const labelledBy = node.getAttribute('aria-labelledby');
    if (labelledBy) {
      const ids = labelledBy.trim().split(/\s+/u);
      const matches = [...node.ownerDocument.querySelectorAll('[id]')].filter(el => ids.includes(el.getAttribute('id')));
      if (matches.length !== ids.length || !matches.every(isVisible)) return false;
      names.push(...matches.map(visibleText));
    }
    for (const child of node.children) {
      if (child.tagName === 'CAPTION' && isVisible(child)) names.push(visibleText(child));
    }
    return names.filter(Boolean).every(name => RESULT_LABELS.has(label(name)));
  }

  function collectScopeNodes({root, marker}, tables, statuses, frames) {
    if (root.matches(TABLES) && hasMatchingLabel(root)) tables.add(root);
    // A nested section owns its headings. An unrelated panel must never donate rows.
    const regions = new Map([[root, !marker || marker === root]]);
    const headingLevel = node => Number(node?.getAttribute('aria-level') ||
      (/^H[1-6]$/.test(node?.tagName) ? node.tagName[1] : 0));
    for (const element of root.querySelectorAll(`${TABLES},${STATUSES},${FRAMES},${HEADINGS},${REGIONS}`)) {
      if (!isVisible(element)) continue;
      const parent = element.parentElement?.closest(REGIONS);
      const owner = parent && root.closest(REGIONS) !== parent ? parent : root;
      if (element.matches(REGIONS)) {
        if (!element.matches('section,[role="region"]') ||
            element.matches('aside,nav,[role="tabpanel"],[role="dialog"]') ||
            !hasMatchingLabel(element)) continue;
        regions.set(element, Boolean(regions.get(owner)));
      }
      if (element === marker) regions.set(owner, true);
      else if (element.matches(HEADINGS) && !element.closest(TABLES)) {
        const subheading = headingLevel(element) > headingLevel(marker) &&
          RESULT_LABELS.has(label(visibleText(element)));
        if (!subheading) regions.set(owner, false);
      }
      if (!regions.get(owner)) continue;
      if (element.matches(TABLES)) {
        if (!element.parentElement?.closest(TABLES) && hasMatchingLabel(element)) tables.add(element);
      } else if (element.matches(STATUSES)) statuses.add(element);
      else if (element.matches(FRAMES)) frames.add(element);
    }
  }

  function collectScreenNodes(page) {
    const origin = page.location.origin;
    const pending = [{document: page, inherited: false}];
    const tables = new Set();
    const statuses = new Set();
    let identified = false;
    for (const {document, inherited} of pending) {
      const found = scopesFor(document, inherited);
      identified ||= found.identified;
      const scopedFrames = new Set();
      for (const scope of found.scopes) collectScopeNodes(scope, tables, statuses, scopedFrames);
      for (const frame of document.querySelectorAll(FRAMES)) {
        if (!isVisible(frame)) continue;
        const nested = frame.contentDocument;
        if (nested?.location?.origin === origin) pending.push({document: nested, inherited: scopedFrames.has(frame)});
      }
    }
    return {identified, tables, statuses};
  }

  function hasStatus(elements, labels) {
    return [...elements].some(element => isVisible(element) && labels.has(label(visibleText(element))));
  }

  function cellNodes(row) {
    return [...row.children].filter(node => ['TD', 'TH'].includes(node.tagName) || CELL_ROLES.has(node.getAttribute('role')));
  }

  function columnHeader(element) {
    return element.getAttribute('role') === 'columnheader' ||
      (element.tagName === 'TH' && !['row', 'rowgroup'].includes(element.getAttribute('scope')));
  }

  function gridInteger(node, name, fallback) {
    const value = node.getAttribute(name);
    return value === null ? fallback : /^[0-9]+$/u.test(value) ? Number(value) : NaN;
  }

  function tableRows(table) {
    const rows = [];
    const spans = new Map();
    let group;
    let previousRow = 0;
    for (const row of table.querySelectorAll(ROWS)) {
      if (row.closest(TABLES) !== table) continue;
      const rowGroup = row.closest(ROW_GROUPS);
      if (rowGroup !== group) spans.clear();
      group = rowGroup;
      const rowIndex = gridInteger(row, 'aria-rowindex', previousRow + 1);
      if (!Number.isSafeInteger(rowIndex) || rowIndex <= previousRow) return null;
      previousRow = rowIndex;

      const cells = new Map();
      const own = [];
      for (const [column, span] of spans) {
        if (span.lastRow < rowIndex) spans.delete(column);
        else if (column === span.cell.column) cells.set(column, span.cell);
      }

      let nextColumn = gridInteger(row, 'aria-colindex', 1);
      if (!Number.isSafeInteger(nextColumn) || nextColumn < 1) return null;
      for (const element of cellNodes(row)) {
        while (spans.has(nextColumn)) nextColumn += 1;
        const column = gridInteger(element, 'aria-colindex', nextColumn);
        const colSpan = gridInteger(element, 'aria-colspan', gridInteger(element, 'colspan', 1));
        const rowSpan = gridInteger(element, 'aria-rowspan', gridInteger(element, 'rowspan', 1));
        if (![column, colSpan, rowSpan].every(Number.isSafeInteger) ||
            column < nextColumn || colSpan < 1 || column + colSpan - 1 > 1000 ||
            rowSpan > 65534 || (rowSpan === 0 && element.hasAttribute('aria-rowspan'))) return null;

        const cell = {element, column, colSpan};
        // Keep hidden cells as occupied slots without reading their text.
        for (let index = column; index < column + colSpan; index += 1) {
          if (spans.has(index)) return null;
          if (rowSpan !== 1) spans.set(index, {cell, lastRow: rowSpan === 0 ? Infinity : rowIndex + rowSpan - 1});
        }
        cells.set(column, cell);
        own.push(cell);
        nextColumn = column + colSpan;
      }
      if (isVisible(row)) rows.push({row, own, cells});
    }
    return rows;
  }

  function identifyTable(table) {
    const rows = tableRows(table);
    if (!rows) return null;
    let headerRows = rows.filter(({row}) => row.closest('thead')?.closest(TABLES) === table);
    if (!headerRows.length) {
      const firstBody = rows.findIndex(({own}) => !own.some(({element}) => columnHeader(element)));
      headerRows = rows.slice(0, firstBody === -1 ? rows.length : firstBody);
    }

    const leaves = new Map();
    for (const {own} of headerRows) {
      for (const cell of own) {
        if (!columnHeader(cell.element) || !isVisible(cell.element)) continue;
        for (let column = cell.column; column < cell.column + cell.colSpan; column += 1) leaves.set(column, cell);
      }
    }
    const fields = {notice: [], revision: [], title: []};
    for (const [column, cell] of leaves) {
      if (cell.colSpan !== 1) continue;
      const name = label(visibleText(cell.element));
      if (NOTICE_LABELS.has(name) || COMBINED_LABELS.has(name)) {
        fields.notice.push({column, combined: COMBINED_LABELS.has(name)});
      }
      if (REVISION_LABELS.has(name)) fields.revision.push(column);
      if (TITLE_LABELS.has(name)) fields.title.push(column);
    }
    if (fields.notice.length !== 1 || fields.revision.length > 1) return null;
    const headerSet = new Set(headerRows);
    return {
      table,
      columns: {
        notice: fields.notice[0].column,
        combined: fields.notice[0].combined,
        revision: fields.revision[0],
        title: fields.title.length === 1 ? fields.title[0] : undefined,
      },
      rows: rows.filter(entry => !headerSet.has(entry) && !entry.own.some(({element}) =>
        element.matches('[role="columnheader"],th[scope="col"],th[scope="colgroup"]') ||
        (!entry.row.closest('tbody') && columnHeader(element)))),
    };
  }

  function validNotice(value) {
    return /^(?:R[0-9]{2}[A-Z]{2}[0-9]{8,12}|[0-9]{8,16})$/i.test(value);
  }

  function normalizedRevision(value) {
    const match = value.match(/^(?:([0-9]{1,3})(?:\s*차)?|차수\s*([0-9]{1,3}))$/u);
    return match ? (match[1] ?? match[2]).padStart(3, '0') : null;
  }

  function readNotice(value, combined) {
    if (validNotice(value)) return {noticeNumber: value.toUpperCase()};
    const pair = value.match(/^([a-z0-9]+)\s*(?:[-/]\s*(.+)|\(\s*([^()]+?)\s*\))$/i);
    if (!pair || !validNotice(pair[1])) return null;
    const valueAtRevision = pair[2] ?? pair[3];
    const officialRevision = normalizedRevision(valueAtRevision);
    if (!officialRevision || (!combined && !/^[0-9]{3}$/u.test(valueAtRevision))) return null;
    return {noticeNumber: pair[1].toUpperCase(), officialRevision};
  }

  function rowStatus({own}, labels) {
    return hasStatus(own.map(({element}) => element), labels);
  }

  function fieldValue(cell) {
    return cell?.colSpan === 1 && isVisible(cell.element) ? visibleText(cell.element) : '';
  }

  function collectCandidates({rows, columns}) {
    const unique = new Map();
    let skipped = 0;
    let skippedRevisions = 0;
    for (const entry of rows) {
      if (rowStatus(entry, EMPTY_LABELS) || rowStatus(entry, LOADING_LABELS)) continue;
      const {cells} = entry;
      const candidate = readNotice(fieldValue(cells.get(columns.notice)), columns.combined);
      if (!candidate) {
        skipped += 1;
        continue;
      }
      const revisionCell = cells.get(columns.revision);
      const revisionValue = fieldValue(revisionCell);
      const revision = normalizedRevision(revisionValue);
      const unreadableRevision = columns.revision !== undefined &&
        (revisionCell?.colSpan !== 1 || !isVisible(revisionCell.element));
      if (unreadableRevision ||
          (revisionValue && (!revision || (candidate.officialRevision && candidate.officialRevision !== revision)))) {
        skipped += 1;
        skippedRevisions += 1;
        continue;
      }
      if (revision) candidate.officialRevision = revision;
      const title = fieldValue(cells.get(columns.title));
      if (title) candidate.title = title;

      const key = JSON.stringify([candidate.noticeNumber, candidate.officialRevision]);
      if (!unique.has(key) || !unique.get(key).title) unique.set(key, candidate);
    }
    const candidates = [...unique.values()];
    return {
      status: candidates.length ? 'READY' : skipped ? 'UNSUPPORTED' : 'EMPTY', candidates, skipped,
      ...(skippedRevisions ? {skippedRevisions} : {}),
    };
  }

  function scanPage(page, viewContext) {
    const result = status => ({status, candidates: [], skipped: 0});
    if (page.visibilityState === 'hidden' || page.location.protocol !== 'https:' ||
        !G2B_HOSTS.has(page.location.host)) return result('WRONG_PAGE');

    const {identified, tables, statuses} = collectScreenNodes(page);
    if (!identified) return result('WRONG_PAGE');
    if (hasStatus(statuses, LOADING_LABELS) || [...tables].some(table => table.closest('[aria-busy="true"]'))) {
      return result('LOADING');
    }
    if (tables.size === 0 && hasStatus(statuses, EMPTY_LABELS)) return result('EMPTY');
    // Separate header and body grids are ambiguous without an explicit link.
    if (tables.size !== 1) return result('UNSUPPORTED');
    const table = identifyTable([...tables][0]);
    if (!table) return result('UNSUPPORTED');
    if (table.rows.some(row => rowStatus(row, LOADING_LABELS))) return result('LOADING');
    const read = collectCandidates(table);
    return read.status === 'READY' && viewContext ? {...read, viewContext: viewContext(table.table)} : read;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {scanPage};
    return undefined;
  }

  // Each injected run shares the isolated world's document. A new table gets a new identity.
  const key = Symbol.for('bidpatch.notice-reader.view-context');
  const context = globalThis[key] ??= {ids: new WeakMap(), sequence: 0};
  return scanPage(document, table => {
    if (!context.ids.has(table)) context.ids.set(table, String(++context.sequence));
    return context.ids.get(table);
  });
})();
