# Changelog

## 0.4.0 — 2026-12-04

- 기본 flash 단축키를 `Alt+S`에서 **`Alt+F`**(macOS Option+F)로 변경했습니다. 동작 변화는 없습니다.
- 마이너 버전 업데이트.


## 0.3.0 — 2026-12-04

모든 텍스트 편집기 표면 지원과 `Shift`+라벨 멀티커서를 추가했습니다.

### 추가

- **표면 해석 (`src/surfaces.ts`)** — `activeTextEditor` → 마지막 포커스 편집기 → 활성 탭 입력(text/diff/multi-diff `vscode.changes`) → 단일 가시 편집기 순으로 flash 대상 편집기를 찾습니다. PR "Changes" 같은 multi-diff에서도 라벨/점프가 동작합니다.
- **`Shift`+라벨 멀티커서** — flash 중 대문자를 누르면 해당 매치에 커서를 추가하고 query/라벨은 유지합니다. 진입 시 선택이 있으면 `Selection(anchor, hitStart)`로 확장합니다. `Esc`는 추가된 커서를 유지합니다.
- **편집기 없음 안내** — webview/custom/notebook처럼 텍스트 편집기를 찾을 수 없는 표면에서는 2초 상태 표시줄 메시지를 보여줍니다.
- **`Alt+S` when 확장** — `editorTextFocus || editorFocus || webviewFocus`.
- **UI Korean evidence** — `04-korean.png`, `05-korean-jump.png` 스크린샷과 상태 표시줄 `한글` 검증.

### 변경 (breaking)

- **라벨은 소문자만** — 대문자 라벨 확장을 되돌렸습니다. 기본 라벨 26개(`asdfghjklqwertyuiopzxcvbnm`), 27번째 매치부터는 라벨이 없습니다. `Shift`+라벨은 멀티커서입니다.
- **라벨 순서** — flash.nvim 선형 거리 정렬은 그대로 유지합니다.

### 테스트

- 단위 테스트 32개: exact 검색, continuation, 소문자 라벨/27번째 무라벨, 표면 해석(webview/custom 포함).
- 통합 E2E 24개 (smoke 3 + feature 21): 기존 21개 + multi-diff + webview 거부 + `Shift`+라벨 멀티커서.
- 실제 데스크톱 UI 5장: `01-launch.png`, `02-flash-labels.png`, `03-after-jump.png`, `04-korean.png`, `05-korean-jump.png`.

## 0.2.0 — 2026-12-04

flash-only로 대폭 단순화한 릴리스입니다. v0.1.0의 nav/퍼지/문자 flash를 제거했습니다.

### 변경 (breaking)

- **진입 단축키 `Alt+S`** — `Ctrl+Alt+S`, nav 모드의 `s` 진입을 제거했습니다.
- **퍼지 모드 제거** — exact 검색만 남았습니다. 라벨 키는 항상 점프하며, fuzzy disambiguation으로 질의가 늘어나지 않습니다.
- **내비게이션/문자 flash 제거** — `v`/`V`, 모션, half-page, 커서 스타일 전환, `f/F/t/T`, `;`/`,`, `*`, 멀티커서 추가를 제거했습니다.
- **Backspace** — 빈 검색어에서도 flash를 종료하지 않습니다. `Esc`만 취소합니다.
- **라벨 순서** — flash.nvim `label.distance` 공식(선형 거리)으로 정렬하고, 설정 문자 뒤에 대문자 라벨을 이어 붙입니다.
- **continuation 규칙** — 대소문자 무시 검색에서 매치 뒤 글자의 대소문자 모두 라벨에서 제외합니다.
- **diff 편집기 지원** — 진입 시 포커스된 쪽 편집기를 캡처해 라벨/점프/상태를 그 편집기에만 적용합니다.
- **`Alt+O` 앵커 교환** — 독립 커맨드/단축키로 유지합니다.

### 테스트

- 단위 테스트: exact 검색 + continuation + flash.nvim 라벨 거리/대문자 라벨 (`node:test`).
- 통합 E2E 21개 (feature 18 + smoke 3): 진입/상태/라벨 점프/continuation/Enter/Backspace/smart case/한글/diff/선택 확장/`o`/무편집.
- 실제 데스크톱 UI: `01-launch.png`, `02-flash-labels.png`, `03-after-jump.png`.

## 0.1.0 — 2026-12-04

첫 릴리스. LazyVim flash.nvim의 핵심 감각만 옮긴 VS Code 미니멀 내비게이션 확장.
