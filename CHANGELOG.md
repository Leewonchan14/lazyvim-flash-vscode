# Changelog

## 0.1.0 — 2026-12-04

첫 릴리스. LazyVim flash.nvim의 핵심 감각만 옮긴 VS Code 미니멀 내비게이션 확장.

### 기능

- **flash 점프** (`s`) — 보이는 영역의 텍스트에 힌트 라벨, 스마트 케이스, 한글 IME 입력, flash.nvim의 continuation 라벨 규칙, `Enter`(최근접)/`Backspace`/`Esc`.
- **퍼지 flash** (`S`) — 줄 단위 부분 수열 검색, 창 길이·커서 거리 기준 랭킹. 퍼지 질의를 글자 단위로 입력할 수 있도록 라벨/질의 동적 구분.
- **`o` 앵커 교환** — 비주얼/줄 선택에서 커서를 반대 끝으로. `Ctrl+Alt+O`는 네이티브 선택에서도 동작.
- **문자 flash** — `f/F/t/T` + 문자, `;`/`,` 반복, `*` 커서 아래 단어.
- **멀티커서 flash** — flash 중 `Shift`+라벨로 커서 추가, flash 유지.
- **선택 flash** — 비주얼 선택에서 flash 점프 시 앵커 유지·선택 확장.
- **`v`/`V` 선택 모드**, `h j k l w b e 0 ^ $ gg G`, `Ctrl+d/u`.
- **상태 표시줄** — `FLASH`/`NAV`/`VIS`/`s: query · n`, 클릭으로 모드 토글.
- **버스트 입력 정렬** — 키 반복 속도에서도 모션이 유실되지 않도록 확장이 자체 nav 커서/앵커를 추적.
- **안전** — 내비게이션/flash 중 문서를 편집하지 않음. 매핑 없는 키는 모드를 끄고 입력.

### 테스트

- 단위 테스트 21개 (`node:test`) — exact/fuzzy/labels.
- 실제 VS Code 확장 호스트 통합 E2E 32개 (@vscode/test-electron, xvfb).
- 실제 데스크톱 UI 스크린샷 검증 (`npm run test:ui`, Playwright CDP + xdotool 폴백).
