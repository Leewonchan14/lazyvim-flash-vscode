# SPEC-ui — 플래시 모드 상태 표시 UI 개선 (v0.5.0)

## Goal

플래시 모드에서 "s: …" 문구가 잘 안 보인다. VSCodeVim처럼 **모드일 때 상태 표시줄
아이템에 색이 들어간 배지**를 입히고, 에디터 안의 프롬프트도 **고대비 주황 알약**으로
바꿔 한눈에 보이게 한다. 매칭·점프 동작은 건드리지 않는다.

참고한 확장:
- **VSCodeVim** — 모드에 따라 상태 표시줄 색을 바꾼다(`vim.statusBarColors`).
- **Flash Nvim for VSCode** — 검색어/모드를 상태 표시줄에 프리뷰로 보여준다.

## Visual target

1. **상태 표시줄 아이템 (active)**
   - `StatusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')`.
     VS Code의 `ExtHostStatusBarEntry.ALLOWED_BACKGROUND_COLORS`는
     `statusBarItem.errorBackground`/`statusBarItem.warningBackground` 두 개만 허용하고
     나머지 ThemeColor는 `undefined`로 버린다. 커스텀 색을 쓰면 배경이 아예 안 칠해진다.
   - 배경을 지정하면 VS Code가 짝인 `statusBarItem.warningForeground`를 자동 적용하므로
     `item.color`는 설정하지 않는다(설정해도 무시됨).
   - idle로 돌아가면 `backgroundColor = undefined`로 되돌려 기본 상태 색으로 복귀.
   - `item.name = 'LazyVim Flash'` 로 상태 표시줄 항목 이름을 지정.
2. **에디터 프롬프트 (primary surface, active line 끝)**
   - 기존 `⟨ … ⟩` 대신 **solid 주황 배경 + 굵은 검정 글자** 알약.
   - `color` = `lazyvimFlash.statusForeground`, `backgroundColor` = `lazyvimFlash.statusBackground`
     (프롬프트는 attachment decoration이라 커스텀 ThemeColor가 그대로 적용된다).
   - `fontWeight: 'bold'`, `margin: '0 0 0 0.8ch'`,
     `border: '1px solid rgba(0, 0, 0, 0.25)'`.
     (`ThemableDecorationAttachmentRenderOptions`에는 `borderRadius`가 없다 —
     attachment 모서리는 둥글게 할 수 없으니 타입 핵을 넣지 말고 사각 알약으로 둔다.)
   - `contentText`는 앞뒤 공백 1칸으로 패딩을 준다: `` ` ${promptText} ` ``.
   - 위치는 지금처럼 active line의 EOL (텍스트 밀림/커서 지터 금지).

## Text format (정확히)

`src/status.ts`:

- `modeLabel(mode)`: `text → 'FLASH'`, `symbol → 'SYM'`, `scope → 'SCOPE'`,
  `line → 'LINE'`, `word → 'WORD'`.
- `queryToken(flash)`: query가 있으면 `“${query}”` (U+201C/U+201D), 없으면 `…`.
- `formatStatus('off', null)` **변경 없음**: `$(zap) FLASH`
- `formatStatus('flash', flash)`:
  `${statusIcon(mode)} ${modeLabel(mode)} ${queryToken} · ${hitCount}`
  - text: `$(zap) FLASH “f” · 13`
  - symbol: `$(symbol-class) SYM “foo” · 3`
- `formatFlashPrompt(flash)`:
  - text: `“f” · 13`
  - 그 외: `SYM “foo” · 3`
  - 빈 query: `… · 0`

기존 `queryLabel()`/`s:` 표기는 제거한다.

## package.json

`contributes.colors` 추가:

```json
"colors": [
  {
    "id": "lazyvimFlash.statusBackground",
    "description": "플래시 모드 프롬프트 알약 배경",
    "defaults": { "dark": "#ff9d2e", "light": "#c2410c", "highContrast": "#ffd700", "highContrastLight": "#8a4b00" }
  },
  {
    "id": "lazyvimFlash.statusForeground",
    "description": "플래시 모드 프롬프트 알약 글자",
    "defaults": { "dark": "#1b1b1b", "light": "#ffffff", "highContrast": "#000000", "highContrastLight": "#ffffff" }
  }
]
```

새 설정·의존성·키바인딩·명령은 추가하지 않는다 (`dependencies`/`devDependencies` 불변).

## Tests (반드시 수정)

- `tests/integration/suite/feature.test.ts`
  - `99`: `/s: … · 0/` → `/FLASH … · 0/`
  - `133`: `/s: flash/` → `/FLASH “flash”/`
  - `671`: `'$(zap) s: fla · 7'` → `'$(zap) FLASH “fla” · 7'`
  - `718`: `/s: … · 0/` → `/FLASH … · 0/`
- `tests/integration/suite/matrix.test.ts`
  - `714`, `721`: `includes('sym')` → `includes('SYM')`
- `tests/ui/run.mjs`
  - `222`, `223`, `249`, `320`: `'s: … · 0'` → `'FLASH … · 0'`
  - **추가 검증**: 플래시 진입 후 상태 표시줄에서 `FLASH` 텍스트를 가진
    `.statusbar-item`의 `getComputedStyle(...).backgroundColor`가
    `rgba(0, 0, 0, 0)`/`transparent`가 **아님**을 assert.
    점프 후 idle로 돌아오면 다시 투명(`rgba(0, 0, 0, 0)`)임을 assert.
    (DOM 조회는 `[...document.querySelectorAll('.statusbar-item')].find(e => e.textContent.includes('FLASH'))`)

## 문서

- `SPEC-extension.md` §Status의 flash 표기(`$(zap) s: …`)를 새 포맷으로 갱신.
- `README.md`에 상태 표시줄/프롬프트 색 커스터마이즈 방법 1줄 추가:
  `workbench.colorCustomizations`의 `lazyvimFlash.statusBackground`/`statusForeground`.

## Acceptance criteria

각 항목은 실행 명령과 기대 결과를 함께 남긴다. `VERIFY-ui.md`에 원본 출력을 붙인다.

1. `npm run typecheck` → exit 0, 오류 0.
2. `npm run build` → `dist/extension.js` 갱신.
3. `npm run test:unit` → fail 0.
4. `npm run test:integration` → fail 0, 통과 케이스 수 보고.
5. `grep -n "s: " src/status.ts` → 출력 없음.
6. `grep -c "lazyvimFlash.statusBackground" package.json` → 1 이상,
   `src/status.ts`와 `src/decorations.ts` 양쪽에 ThemeColor 사용.
7. idle 텍스트는 정확히 `$(zap) FLASH` (기존 테스트 676 유지).
8. 매칭/점프/멀티커서/오리진 동작·decoration count(`match`,`label`,`prompt`) 불변
   (기존 integration matrix 그대로 통과).

## Allowed files

- `src/status.ts`
- `src/decorations.ts`
- `package.json`
- `tests/integration/suite/feature.test.ts`
- `tests/integration/suite/matrix.test.ts`
- `tests/ui/run.mjs`
- `SPEC-extension.md`
- `README.md`
- `VERIFY-ui.md` (신규, 검증 로그)

`src/extension.ts`의 상태 텍스트 호출부는 시그니처가 바뀌지 않으므로 수정하지 않는다.
그 외 파일은 건드리지 말 것. git rebase/reset/amend/force-push 금지.

## Verification commands (omp가 실행)

```sh
npm run typecheck
npm run build
npm run test:unit
npm run test:integration
```

UI 테스트(`npm run test:ui`)는 Hermes가 별도로 실행해 스크린샷을 검토한다.
