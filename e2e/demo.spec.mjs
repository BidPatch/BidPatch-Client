import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name })

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: '대시보드' })).toBeVisible()
})

test('정정 근거에서 예시 증빙을 보완하고 홈 집계와 제출 표시를 확인한다', async ({ page }) => {
  await expect(page.getByRole('button', { name: /미처리 업무\s*4\s*건/ })).toBeVisible()
  await page.getByText('유사 사업 실적증명서 1건 추가', { exact: true }).click()
  await tab(page, /정정 비교/).click()
  for (const amount of [1, 2]) {
    await expect(
      page.getByText('유사 사업 실적증명서 ' + amount + '건을 제출해야 합니다.'),
    ).toBeVisible()
  }
  await button(page, '연결된 요건 확인').click()
  await button(page, '서류 보완').click()
  await button(page, '예시 실적증명서 선택').click()
  await button(page, '추가하고 재검토').click()
  await expect(page.getByRole('heading', { name: '추가 실적증명서 (데모용).docx' })).toBeVisible()
  await expect(tab(page, /^체크리스트$/)).toBeVisible()
  await tab(page, /제출 표시/).click()
  await button(page, '실적증명서 제출 완료로 직접 표시').click()
  await button(page, '실적증명서 제출 완료 표시 해제').click()
  await button(page, '대시보드').click()
  await expect(page.getByRole('button', { name: /미처리 업무\s*3\s*건/ })).toBeVisible()
  await expect(page.getByText('유사 사업 실적증명서 1건 추가', { exact: true })).toHaveCount(0)
  await button(page, '로그인').click()
  const dialog = page.getByRole('dialog')
  await button(dialog, '예시 계정 자동 입력').click()
  await button(dialog, '로그인').click()
  await expect(button(page, '내 계정')).toBeVisible()
  await expect(page.getByRole('button', { name: /미처리 업무\s*4\s*건/ })).toBeVisible()
  await button(page, '내 계정').click()
  await button(dialog, '로그아웃').click()
  await expect(button(page, '로그인')).toBeVisible()
})

test('월 이동과 상세 페이지 방문 후에도 선택 날짜와 미처리 업무가 유지된다', async ({ page }) => {
  const details = page.locator('#day-details')
  await expect(details).toContainText('12월 12일 토요일')
  await button(page, '다음 달').click()
  await expect(page.getByRole('heading', { name: '2027년 1월' })).toBeVisible()
  await expect(page.getByRole('button', { name: /미처리 업무.*4건/ })).toBeVisible()
  await button(page, '오늘').click()
  await page.getByRole('button', { name: /12월 10일 목요일, 일정 2건/ }).click()
  await expect(details).toContainText('KWCAG 2.2')
  await button(details, '변경 비교 보기').click()
  await expect(tab(page, /정정 비교/)).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(details).toContainText('12월 10일 목요일')
  await page.reload()
  await expect(details).toContainText('12월 10일 목요일')
  await page.getByRole('button', { name: /12월 10일 목요일, 일정 2건/ }).press('ArrowRight')
  await expect(details).toContainText('12월 11일 금요일')
  await page.getByRole('button', { name: /12월 13일 일요일, 일정 1건/ }).click()
  await expect(details).toContainText('17:00')
  await expect(details).toContainText('유사 사업 실적증명서')
  await button(details, '제출 현황 보기').click()
  await expect(tab(page, /제출 표시/)).toHaveAttribute('aria-selected', 'true')
})

test('좁은 화면에서 일정을 선택하면 상세 패널을 달력 아래에서 볼 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const month = page.getByRole('region', { name: '월간 공고 일정' })
  await page.getByRole('button', { name: /12월 21일 월요일, 일정 1건/ }).click()
  const detail = page.locator('#day-details')
  await expect(detail).toContainText('공동수급협정서')
  await expect(detail).toBeInViewport()
  expect((await detail.boundingBox()).y).toBeGreaterThan((await month.boundingBox()).y)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test('모바일에서 예시 회원가입과 로그인 후 새로고침하면 초기화한다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, '로그인').click()
  const dialog = page.getByRole('dialog')
  await button(dialog, '회원가입').click()
  await dialog.getByLabel(/예시 이메일/).fill('demo-check@example.com')
  await dialog.getByLabel('데모 비밀번호').fill('Readme-sample-2026')
  await button(dialog, '회원가입').click()
  await expect(dialog.getByRole('status')).toContainText('가입했어요')
  await dialog.getByLabel('데모 비밀번호').fill('Readme-sample-2026')
  await button(dialog, '로그인').click()
  await expect(button(page, '내 계정')).toBeVisible()
  await page.reload()
  await expect(button(page, '로그인')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test('screenshots · README 화면과 직접 링크', async ({ page }) => {
  for (const [name, route, heading] of [
    ['dashboard', 'home', '대시보드'],
    ['changes', 'detail?id=system&tab=changes', '바뀐 내용'],
    ['review', 'detail?id=system&tab=checklist', '요건별 검토 결과'],
  ]) {
    await page.goto('./#/' + route)
    await expect(page.getByRole('heading', { name: new RegExp(heading) }).first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expect(page.locator('img[src$="mark.svg"]')).toHaveJSProperty('complete', true)
    expect(await page.locator('img[src$="mark.svg"]').evaluate((el) => el.naturalWidth)).toBeGreaterThan(
      0,
    )
    if (process.env.npm_lifecycle_event === 'screenshots') {
      await page.screenshot({
        path: 'docs/screens/' + name + '.png',
        fullPage: true,
        animations: 'disabled',
      })
    }
  }
})

test('교체본 삭제 후 이전 파일은 복원되지 않고 검토 이력과 차수는 보존된다', async ({ page }) => {
  const sent = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/')) sent.push(req.url())
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/detail?id=system&tab=documents')
  await button(page, '교체').first().click()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'proof-new.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test') })
  await button(page, '교체하고 재검토').click()
  await button(page, 'proof-new.pdf 삭제').click()
  await expect(page.getByText(/이전 파일은 자동으로 복구되지 않습니다/)).toBeVisible()
  await button(page, '삭제 확인').click()
  await expect(button(page, '실적증명서.pdf 삭제')).toHaveCount(0)
  await button(page, '사업자등록증.pdf 삭제').click()
  await button(page, '삭제 확인').click()
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
  await page.getByLabel('검토 이력').selectOption('demo-1')
  await expect(page.getByText(/선택한 검토에 사용한 서류/)).toBeVisible()
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  await tab(page, /체크리스트/).click()
  await expect(page.getByRole('heading', { name: /요건별 검토 결과/ })).toBeVisible()
  await expect(page.getByText('검토할 서류가 없어요')).toHaveCount(0)
  await page.getByLabel('공고 버전').selectOption('system-v1')
  await expect(page.getByText('유사 사업 수행 실적 1건 이상')).toBeVisible()
  await expect(page.getByRole('button', { name: '추적 해제', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await button(page, '최신 기록 보기').click()
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
  expect(sent).toEqual([])
})

test('공개 데모 공고 등록은 읽기 전용이며 이전 링크를 열어도 서버로 보내지 않는다', async ({ page }) => {
  const sent = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/')) sent.push(req.url())
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/notices?filter=import')
  const guide = page.locator('#notice-registration')
  const toggle = button(guide, '나라장터 공고번호로 등록')
  const content = guide.locator('#notice-registration-content')
  await expect(toggle).toHaveAttribute('aria-controls', 'notice-registration-content')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(content).toBeVisible()
  await expect(guide).toContainText('읽기 전용 예시입니다.')
  await expect(guide).toContainText('실제 공고는 등록되지 않아요.')
  await expect(page.getByText('확장으로 가져오기')).toHaveCount(0)
  await expect(page.getByLabel('가져오기 ID')).toHaveCount(0)
  await expect(button(guide, '공고 등록 닫기')).toHaveCount(0)
  await expect(button(page, '공고 등록하기')).toHaveCount(0)
  await toggle.click()
  await expect(guide).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(content).toBeHidden()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(content).toBeVisible()
  await page.goto('./#/notices?importId=old-result')
  await expect(content).toBeVisible()
  await expect(content).toContainText('읽기 전용 예시입니다.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  expect(sent).toEqual([])
})

test('정정 전후 비교에서 상태 변동과 두 버전의 요건 링크를 확인한다', async ({ page }) => {
  await page.goto('./#/detail?id=system&tab=changes')
  await button(page, '정정 전후 검토 결과 비교').click()
  await expect(page.getByText('충족 → 보완 필요')).toBeVisible()
  await button(page, '이전 요건 보기').first().click()
  await expect(page.getByLabel('공고 버전')).toHaveValue('system-v1')
  await page.goBack()
  await button(page, '정정 전후 검토 결과 비교').click()
  await button(page, '현재 요건 보기').first().click()
  await expect(tab(page, /체크리스트/)).toHaveAttribute('aria-selected', 'true')
})

test('모바일 체험에서 직접 추가한 PDF를 검색하고 확대한다', async ({ page, context }) => {
  const sample = await context.newPage()
  await sample.setContent('<p style="break-after:page">BidPatch example</p><p>Certificate 2026</p>')
  const buffer = await sample.pdf()
  await sample.close()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/detail?id=system&tab=documents')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'sample.pdf', mimeType: 'application/pdf', buffer })
  await button(page, '추가하고 재검토').click()
  await button(page, 'sample.pdf 미리보기').first().click()
  const dialog = page.getByRole('dialog', { name: 'PDF 미리보기' })
  await expect(dialog.locator('canvas[aria-label="1쪽"]')).toBeVisible()
  await dialog.getByLabel('PDF 문구 검색').fill('certificate')
  await button(dialog, '다음 찾기').click()
  await expect(dialog.locator('canvas[aria-label="2쪽"]')).toBeVisible()
  await expect(dialog.locator('mark').first()).toBeVisible()
  await button(dialog, '확대').click()
  await expect(button(dialog, '폭에 맞추기')).toHaveText('125%')
  await button(dialog, '이전 쪽').click()
  await expect(dialog.getByLabel('쪽 번호')).toHaveValue('1')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('대시보드에서 마감이 임박한 미처리 요건을 바로 연다', async ({ page }) => {
  await expect(page.getByText(/가장 가까운 마감/)).toBeVisible()
  await button(page, '요건 바로 보기').click()
  await expect(tab(page, /체크리스트/)).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/itemId=/)
})
