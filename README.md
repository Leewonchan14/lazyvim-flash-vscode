# LazyVim Flash for VS Code

<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="LazyVim Flash"></p>

[flash.nvim](https://github.com/folke/flash.nvim)의 핵심만 옮긴 VS Code flash 점프 확장입니다. 같은 이름의 [Chrome 확장](https://github.com/Leewonchan14/lazyvim-flash-chrome)과 같은 감각을 씁니다.

- **`Alt+F` flash** — 보이는 영역의 텍스트에 hint 라벨을 띄우고, 한 글자로 점프합니다. 선택이 있어도 빈 검색어로 시작합니다.
- **`Alt+S` 선택 모드** — 진입 커서(또는 기존 앵커)에서 목표까지 매번 선택으로 점프합니다.
- **`Alt+T` 심볼 / `Alt+Shift+T` 스코프** — 문서 심볼과 커서를 감싸는 선택 범위에 라벨을 붙입니다. 심볼 라벨은 대문자라 소문자로 이름을 필터링할 수 있습니다.
- **`Alt+L` 줄 / `Alt+W` 단어 hint** — 보이는 줄의 첫 비공백 문자, 모든 단어 시작 위치로 점프합니다.
- **모든 텍스트 편집기 표면** — 일반 편집기, `vscode.diff`, multi-diff/PR "Changes"(`vscode.changes`), custom text editor에서 동작합니다. 일반 텍스트 탭에서는 보이는 모든 분할 편집기에 전역 라벨을 붙입니다.
- **flash.nvim 라벨 순서** — 커서에서의 선형 거리(`|line * columns + col − cursor|`) 순으로 가까운 매치부터 `a`, `s`, `d`… 라벨을 받습니다. 텍스트 모드는 설정한 소문자 26개, 심볼 모드는 같은 문자를 대문자로 씁니다.
- **`Shift`+라벨 멀티커서** — flash가 열린 상태에서 대문자를 누르면 해당 매치에 커서를 추가하고 flash는 그대로 유지됩니다. 선택 모드에서는 겹치지 않는 빈 커서를 추가합니다.
- **exact + smart case** — 정확한 부분 문자열만 찾고, 검색어에 대문자(라틴)가 있을 때만 대소문자를 구분합니다.
- **continuation 규칙** — 대소문자 무시 검색에서는 매치 바로 뒤 글자의 대소문자 모두 라벨에서 제외해, 라벨 키가 검색어를 늘리지 않고 점프합니다.
- **자동 스크롤** — 보이는 매치가 없으면 문서 전체에서 가장 가까운 매치를 가운데로 스크롤한 뒤 다시 라벨을 붙입니다. 검색어 값마다 한 번만 스크롤합니다.
- **원점 복귀** — `Alt+Backspace`로 마지막 점프 전 커서/선택으로 돌아갑니다. 반복하면 최근 30개까지 거슬러 갑니다.
- **`Ctrl+Enter` 전체 선택** — 현재 텍스트 매치를 모두 멀티 선택으로 만듭니다.
- **한글 검색** — 한글 텍스트는 두벌식·초성 영문 키로 찾습니다(`gks`→한, `gr`→한글). flash 중 한글을 직접 입력하면 두벌식 영문 키열로 변환됩니다(`한`→`gks`, `ㅁ`→`a` 라벨 선택).
- **`o` 앵커 교환** — `Alt+O`로 네이티브 선택의 anchor ↔ active를 바꿉니다.
- **diff 지원** — diff/multi-diff에서 현재 텍스트 편집기를 캡처해 그쪽에서만 라벨/점프합니다.
- **안전** — flash 중에는 문서를 편집하지 않습니다. 빈 검색어에서 Backspace를 눌러도 flash는 유지되고, `Esc`만 취소합니다. `Esc`는 추가된 멀티커서를 지우지 않습니다.

![flash labels](docs/02-flash-labels.png)

## 설치

VSIX로 설치합니다.

```sh
code --install-extension lazyvim-flash-vscode-0.5.4.vsix
```

또는 VS Code에서 **확장 → `...` → VSIX에서 설치**를 선택합니다.

## 사용

1. 편집기에서 `Alt+F` — 상태 표시줄이 `$(zap) FLASH`에서 `$(zap) FLASH … · 0`으로 바뀝니다.
2. 검색어 입력 (예: `fla`) — 보이는 매치에 라벨이 붙고 상태 표시줄에 `FLASH “fla” · 7`이 표시됩니다.
3. 라벨 키 입력 → 해당 매치로 점프합니다. `Enter`는 가장 가까운 매치, `Esc`는 취소.
4. `Shift`+라벨 → 해당 매치에 커서를 추가합니다. flash는 계속 열려 있습니다.
5. `Alt+Backspace` → 마지막 점프 전 위치로 돌아갑니다.
6. 선택이 있는 상태에서 flash하면 앵커를 유지한 채 선택이 확장됩니다. `Alt+S`는 선택이 비어 있어도 진입 커서를 앵커로 삼아 항상 범위를 선택합니다.

| 키 | 동작 |
| --- | --- |
| `Alt+F` | 텍스트 flash 시작 (어떤 선택 상태에서도 빈 검색어) |
| `Alt+S` | 선택 모드 flash (앵커 → 목표를 항상 선택) |
| `Alt+T` | 문서 심볼 라벨 (대문자 라벨, 소문자 이름 필터) |
| `Alt+Shift+T` | 커서를 감싸는 스코프 라벨 (안쪽부터) |
| `Alt+L` | 보이는 줄 첫 비공백 문자 라벨 |
| `Alt+W` | 보이는 줄의 모든 단어 시작 라벨 |
| `Alt+Backspace` | 마지막 점프 전 위치로 복귀 (최대 30단계) |
| `Ctrl+Enter` | 현재 텍스트 매치 전체를 멀티 선택 |
| `Alt+O` | 선택 앵커 ↔ 커서 교환 (`editorHasSelection`) |
| 문자 | 검색어에 추가 (심볼 모드는 이름 필터) |
| 라벨 문자 | 해당 매치로 점프 (대소문자 구분) |
| `Shift`+라벨 | 해당 매치에 커서 추가, flash 유지 (선택 모드는 빈 커서) |
| `Enter` | 가장 가까운 매치로 점프 |
| `Backspace` | 검색어에서 UTF-16 한 단위 삭제, 빈 검색어면 유지 |
| `Esc` | flash 취소 (문서/선택/추가된 커서는 그대로) |

### 한글 자모 검색 (두벌식)

한글 텍스트는 두벌식 영문 키 조합으로 찾습니다. 한글을 직접 입력하지 않아도 됩니다. `한글`을 기준으로:

| 입력 | 매치 |
| --- | --- |
| `g` | `ㅎ`/`하`/`한` (접두) |
| `gk` | `하`/`한` |
| `gks` | `한` |
| `gksrmf` | `한글` |

- 매치는 음절 시작(초성)에서만 시작하고, 질의는 음절 중간에서 끝날 수 있습니다.
- 다음 입력이 될 키(예: `g` 뒤의 `k`)는 라벨에서 제외되어 점프 대신 질의가 길어집니다.
- 소문자 라틴 키를 두벌식 키열로 그대로 사용합니다. 공백·숫자·문장부호나 대문자 두벌식 키(`R`/`E`/`Q`/`T`/`W`/`O`/`P`)가 아닌 대문자 라틴이 있으면 자모 경로를 끄고 기존 exact 검색과 Shift+라벨로 동작합니다.
- flash 중 한글을 직접 입력하면 두벌식 영문 키열로 변환되어 일반 영문 입력과 똑같이 처리됩니다(`한`→`gks`, `한글`→`gksrmf`, `ㅁ`→`a`). 변환 결과가 1글자면 단일 문자 규칙을 타서 활성 라벨이면 점프하고(`ㅁ`→`a`, `ㅎ`→`g`), 2글자 이상이면 라벨 검사를 건너뛰고 검색어에 통째로 붙습니다.
- IME 조합(`compositionStart`/`replacePreviousChar`/`compositionEnd`) 중에는 검색어만 조합 시작 전 검색어 + 조합 중인 키열(`base + 키열`)로 갱신됩니다. 새로 입력한 키가 현재 라벨과 겹치면(`ㅁ`→`a`, `하`→`함`의 받침 `ㅁ`도 포함) 잠시 보류합니다. **250ms 안에 음절로 자라면 검색어로 이어지고, 그대로 멈추거나 조합이 커밋되면 그 라벨로 점프합니다.** 검색어가 없는 줄·단어 힌트에서는 바로 점프합니다. 조합 밖에서 입력한 단독 호환 자모(`ㅁ`)도 라벨 선택으로 소비됩니다.
- 조합 중 라벨로 점프해 flash가 끝나면 그 조합의 나머지 이벤트(한글 `type`, `replacePreviousChar`, `compositionType`, `compositionEnd`)는 문서로 전달되지 않습니다. 새 조합(`compositionStart`)이나 한글이 아닌 입력부터 다시 정상 동작합니다.
- 문서는 어떤 경우에도 편집되지 않습니다.
- `lazyvimFlash.koreanJamo`를 `false`로 두면 자모 경로 없이 exact 검색만 사용합니다.

### 한글 초성 검색

같은 두벌식 키로 한글의 **초성**(첫 자음)만 이어서 입력해도 매치됩니다. `한글`을 기준으로:

| 입력 | 매치 |
| --- | --- |
| `gr` | `한글` (ㅎ+ㄱ) |
| `grd` | `한국어` (ㅎ+ㄱ+ㅇ) |
| `r` | `가`, `값` (ㄱ) |
| `q` | `밥` (ㅂ) |
| `rr` | `가구` (ㄱ+ㄱ) |

- 초성 매치는 음절 시작에서만 시작하고, 다음 초성이 이어지는 동안 질의가 길어집니다. `한글`에서 `g`를 누르면 `한`만 매치되고 `r`은 라벨에서 제외되어 `gr` 확장으로 이어집니다.
- exact 검색과 전체 두벌식 키(자모) 매치가 같은 위치에서 우선하며, 초성은 그 뒤를 채웁니다. `gks`/`gksrmf` 동작은 그대로입니다.
- 호환 자모 자음(`ㄱ`..`ㅎ`, 겹자음은 두 키)도 초성 질의로 쓸 수 있습니다.
- 대문자 두벌식 키(`R`, `E`, `Q`, `T`, `W`, `O`, `P`)도 키열로 매치됩니다. IME로 `까`(`Rk`), `있어`(`dlTdj`)를 입력해도 매치됩니다. 그 밖의 대문자 라틴은 기존대로 자모 경로를 끕니다.
- `lazyvimFlash.koreanChosung`을 `false`로 두면 초성 경로만 끄고 exact/자모 검색은 유지합니다.

## 설정

| 설정 | 기본값 | 설명 |
| --- | --- | --- |
| `lazyvimFlash.labelCharset` | `asdfghjklqwertyuiopzxcvbnm` | 힌트 라벨 문자 순서 (소문자 26개) |
| `lazyvimFlash.smartCase` | `true` | 대문자 포함 검색어만 대소문자 구분 |
| `lazyvimFlash.showStatusBar` | `true` | 상태 표시줄 아이템 표시 |
| `lazyvimFlash.autoScroll` | `true` | 보이는 매치가 없으면 문서 전체에서 가장 가까운 매치로 한 번 스크롤 |
| `lazyvimFlash.multiWindow` | `true` | 일반 텍스트 탭에서 보이는 모든 분할 편집기에 전역 라벨 표시 |
| `lazyvimFlash.labelReuse` | `true` | 검색어가 길어질 때 살아남은 위치의 이전 라벨 유지 |
| `lazyvimFlash.labelPlacement` | `before` | 라벨 배지를 매치 시작 앞(`before`) 또는 끝 뒤(`after`)에 표시 |
| `lazyvimFlash.koreanJamo` | `true` | 한글을 두벌식 자모 접두로 매치 (`g`→하, `gks`→한). 플래시 중 한글 입력은 두벌식 키열로 변환 (`한`→`gks`, `ㅁ`→`a` 라벨 선택) |
| `lazyvimFlash.koreanChosung` | `true` | 한글을 초성 키 열로도 매치 (`gr`→한글, `r`→값, `q`→밥). 대문자 두벌식 키도 매치 (`까`→`Rk`, `있어`→`dlTdj`) |

프롬프트 색은 `workbench.colorCustomizations`의 `lazyvimFlash.statusBackground`/`statusForeground`로 바꿀 수 있고, 상태 표시줄은 테마의 warning 색을 따릅니다.

## 테스트

실제 VS Code 확장 호스트에서 도는 통합 테스트와 실제 데스크톱 UI 스크린샷 검증이 포함되어 있습니다.

```sh
npm install
npm run typecheck
npm run build
npm run test:unit          # 검색/라벨/표면 해석 단위 테스트 (node:test)
npm run test:integration   # VS Code 확장 호스트 E2E (xvfb 자동)
npm run test:ui            # 데스크톱 UI 스크린샷 (Playwright CDP, xdotool 폴백)
```

- 픽스처: `tests/fixtures/sample.ts`
- E2E: 599개 데이터 기반 matrix + 56개 feature/smoke/selection-entry = **655개** (0 failed)
- 아티팩트: `tests/integration/artifacts/report.json`, `tests/ui/artifacts/*.png`
  (`01-launch.png` … `10-origin.png`: flash, 한글 입력 변환·자모 검색, 선택 모드, 심볼, 줄/단어 hint, 원점 복귀)
- VS Code 다운로드 캐시: `.vscode-test/` (gitignore)

## 제한

- Vim이 아닙니다: 모션, 비주얼 모드, operator, count, register, mark, macro는 없습니다.
- VSCodeVim처럼 `type` 명령을 가로채므로 두 확장을 동시에 켜면 충돌합니다.
- 기본 검색은 "보이는 영역"입니다. `autoScroll`이 켜져 있으면 보이는 매치가 없을 때 문서 전체에서 가장 가까운 매치로 한 번만 스크롤합니다.
- 라벨은 설정한 문자 수(기본 26개)만큼이며, 그보다 먼 매치는 라벨 없이 강조만 됩니다. 심볼 모드는 대문자 라벨을 씁니다.
- **Webview는 지원하지 않습니다** — PR 설명/코멘트, 확장 README 같은 webview 내용은 다른 확장이 읽을 수 없습니다. `Alt+F`는 `flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다`를 2초간 표시하고 flash를 시작하지 않습니다.
- **Custom editor** — 같은 문서의 `TextEditor`가 보이면 그 편집기에서 동작하지만, custom editor만 열려 있으면 VS Code API에 노출되는 `TextEditor`가 없어 webview와 같은 안내를 표시합니다.
- 편집 단축키(`Ctrl+V` 등)는 막지 않습니다. flash가 아닐 때의 타이핑은 그대로 편집기로 전달됩니다.

## 라이선스

MIT. 아이콘과 이름은 [lazyvim-flash-chrome](https://github.com/Leewonchan14/lazyvim-flash-chrome)에서 이어집니다.
