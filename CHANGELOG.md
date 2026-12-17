# Changelog

## 0.5.3 — 2026-12-17

한글 입력을 두벌식 영문 키열로 변환하는 릴리스입니다.

### 변경

- **flash 중 한글 입력 → 두벌식 키열 변환** — 한글 음절과 호환 자모를 두벌식 영문 키열로 변환해
  일반 영문 입력처럼 처리합니다(`한`→`gks`, `한글`→`gksrmf`, 호환 자모 `ㅁ`→`a`). 변환 결과가
  1글자면 단일 문자 규칙을 타서 활성 라벨이면 점프하고(`ㅁ`→`a`, `ㅎ`→`g`), 2글자 이상이면
  라벨 검사를 건너뛰고 검색어에 통째로 붙습니다. 문서는 어떤 경우에도 편집되지 않습니다.
- **IME 조합 중 라벨 점프 방지** — 조합(`compositionStart`/`replacePreviousChar`/`compositionEnd`) 동안
  검색어만 `기존 검색어 + 조합 키열`로 갱신되고 라벨 점프가 일어나지 않습니다. 조합 중인 키열이
  현재 라벨과 겹치는 1글자면 보류하고 음절로 자라면 검색어로 이어가며, 단독 호환 자모가
  커밋되면 그 라벨을 선택합니다.
- **대문자 두벌식 키 매치** — 초성/자모 매처가 대문자 두벌식 키(`R`, `E`, `Q`, `T`, `W`, `O`, `P`)를
  받아들여 `까`(`Rk`), `있어`(`dlTdj`)도 매치됩니다. 그 밖의 대문자 라틴은 기존대로 자모 경로를 끕니다.

### 테스트

- 단위 90개, 통합 648개(2회 연속), UI 스크린샷 10장 전체 통과.

## 0.5.2 — 2026-12-16

한글 입력을 플래시 검색어에서 제외한 릴리스입니다.

### 변경

- **flash 중 한글 입력 무시** — 플래시가 활성인 동안에는 한글(IME 조합 포함)이 검색어에 들어가지
  않고 무시되며 문서도 편집되지 않습니다. 한글 텍스트는 두벌식 자모(`gks`→한)와 초성(`gr`→한글)
  영문 키로 계속 검색합니다.
- **한글 IME 조합 상태 머신 제거** — `compositionStart`/`replacePreviousChar`/`compositionEnd`는
  플래시 중 그대로 무시하고, 일반 편집 중에만 기본 동작으로 전달합니다.

### 테스트

- 단위 90개, 통합 641개(한글 입력 무시·IME 무시 케이스로 갱신), UI 스크린샷 10장 전체 통과.

## 0.5.1 — 2026-12-10

한글 검색을 다듬고 선택 프리필을 제거한 릴리스입니다.

### 추가

- **한글 두벌식 자모 검색** — `g → ㅎ…`, `gk → 하…`, `gks → 한…`, `gksrmf → 한글`처럼
  자모 접두마다 라벨이 뜹니다. 라벨 충돌을 막기 위해 다음 입력 키는 라벨에서 제외됩니다.
- **한글 초성 검색** — `한글`을 `gr`(ㅎ+ㄱ)로도 찾습니다. `한국어`는 `grd`, `값`은 `r`, `밥`은 `q`.
  설정 `lazyvimFlash.koreanChosung`으로 끌 수 있습니다.
- **한글 IME 조합 대응** — `compositionStart`/`replacePreviousChar`/`compositionEnd` 상태 머신으로
  조합 중 질의 누적을 막고, 조합 중 라벨 점프와 문서 무편집을 보장합니다.
- **한글 auto-scroll** — 보이는 한글 hit가 없으면 문서 전체에서 가장 가까운 한글 hit로 스크롤합니다.

### 변경

- **flash 진입 프리필 제거** — 어떤 선택/커서 상황에서도 검색어는 빈 상태로 시작합니다.
- **라벨 reuse 안정화** — 자모/초성 hit 집합이 바뀌는 질의 전환에서는 이전 라벨을 재사용하지 않아
  가장 가까운 라벨이 사라지지 않습니다.
- **설정** — `lazyvimFlash.koreanJamo`(기본 true), `lazyvimFlash.koreanChosung`(기본 true) 추가.

### 테스트

- 단위 88개, 통합 641개, UI 스크린샷 10장 전체 통과.

## 0.5.0 — 2026-12-07

플래시 모드 표시 UI를 고대비 배지로 바꾼 릴리스입니다. 점프/검색 동작은 그대로입니다.

### 변경

- **상태 표시줄 배지** — 플래시 중에는 상태 표시줄 아이템이 테마의 warning 배경/전경으로 바뀌어
  `⚡ FLASH “fla” · 7`처럼 표시됩니다. idle이면 기존 `$(zap) FLASH`로 돌아갑니다.
- **에디터 프롬프트 알약** — active line 끝의 `⟨ s: … ⟩`를 주황 solid 배경 + 굵은 글자의
  `“fla” · 7` 알약으로 교체했습니다. 색은 `lazyvimFlash.statusBackground`/`statusForeground`로
  테마에서 바꿀 수 있습니다.
- **모드 라벨** — `s:` 대신 `FLASH`/`SYM`/`SCOPE`/`LINE`/`WORD`와 검색어 인용(`“…”`)을 씁니다.

### 테스트

- 단위 76, 통합/E2E 623 (0 failed), UI 스크린샷 10장 + 상태 배지 배경 자동 검증.

## 0.4.1 — 2026-12-04

flash.nvim식 선택/멀티윈도우/원점 복귀와 추가 hint 모드를 넣은 릴리스입니다.

### 추가

- **선택 prefill (`Alt+F`)** — 한 줄의 인쇄 가능한 선택 텍스트를 검색어로 미리 채우고 기존 앵커를 유지합니다. 여러 줄 선택은 검색어를 비웁니다.
- **선택 모드 (`Alt+S`)** — 선택이 비어 있으면 진입 커서를 앵커로 삼아, 모든 라벨/Enter 점프가 앵커 → 목표 선택이 됩니다.
- **원점 히스토리 (`Alt+Backspace`)** — 점프 전 커서/선택을 최대 30개까지 저장하고 최신 항목부터 복귀합니다. 닫힌 문서 항목은 건너뜁니다.
- **자동 스크롤** — 보이는 매치가 없으면 문서 전체에서 가장 가까운 매치를 가운데로 스크롤한 뒤 다시 라벨을 붙입니다. 검색어 값마다 한 번만 스크롤하며 커서/선택은 움직이지 않습니다.
- **멀티윈도우 텍스트 flash** — 일반 텍스트 탭에서 보이는 모든 분할 편집기(서로 다른 URI)의 매치에 전역 라벨을 붙이고, 점프 시 해당 편집기로 포커스합니다. diff/multi-diff는 단일 편집기로 유지합니다.
- **전체 매치 선택 (`Ctrl+Enter`)** — 텍스트 flash의 현재 매치를 모두 멀티 선택으로 만듭니다.
- **심볼/스코프/줄/단어 hint** — `Alt+T`, `Alt+Shift+T`, `Alt+L`, `Alt+W`.
- **라벨 안정성/배치** — 검색어가 길어질 때 살아남은 위치의 라벨을 재사용하고(`labelReuse`), 배지를 매치 앞/뒤에 배치할 수 있습니다(`labelPlacement`).

### 설정

- `lazyvimFlash.autoScroll`, `lazyvimFlash.multiWindow`, `lazyvimFlash.labelReuse`, `lazyvimFlash.labelPlacement` 추가.

### 테스트

- 단위 테스트 76개 통과.
- E2E **623개** (599개 matrix + 24개 기존 feature/smoke) 전부 통과. matrix는 검색어/커서/선택/한글·이모지/심볼·스코프/자동 스크롤/멀티윈도우/라벨 안정성/전체 선택/원점 복귀를 조합합니다.
- 실제 UI 스크린샷 10장 (텍스트 flash, 한글, 선택 모드, 심볼, 줄/단어 hint, 원점 복귀).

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
