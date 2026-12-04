# LazyVim Flash for VS Code

<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="LazyVim Flash"></p>

LazyVim의 [flash.nvim](https://github.com/folke/flash.nvim)에서 VS Code에 필요한 것만 덜어낸 미니멀 키보드 내비게이션 확장입니다. 같은 이름의 [Chrome 확장](https://github.com/Leewonchan14/lazyvim-flash-chrome)과 같은 감각을 씁니다.

- **flash 점프** — `s`로 보이는 텍스트에 힌트 라벨을 띄우고 한 글자로 점프합니다. 스마트 케이스, 한글 IME 입력, flash.nvim의 continuation 라벨 규칙을 지원합니다.
- **퍼지 flash** — `S`로 줄 단위 부분 수열(subsequence) 검색. 질의를 글자 단위로 입력할 수 있도록 라벨과 질의를 동적으로 구분합니다.
- **`o` 앵커 교환** — 비주얼/줄 선택에서 커서를 반대쪽 끝으로 옮깁니다. `Ctrl+Alt+O`는 네이티브 선택에서도 동작합니다.
- **문자 플래시** — `f/F/t/T` 뒤에 문자를 누르면 화면의 해당 문자에 라벨이 붙습니다. `;`/`,` 반복, `*` 커서 아래 단어.
- **멀티커서 flash** — flash 중 `Shift`+라벨로 커서를 추가하고 계속 플래시할 수 있습니다.
- **선택 flash** — 비주얼 선택에서 flash를 쓰면 앵커를 유지한 채 선택이 확장됩니다.
- **`v`/`V` 선택 모드**, `h j k l w b e 0 ^ $ gg G`, `Ctrl+d/u`.
- **안전** — 내비게이션/flash 중에는 문서를 편집하지 않습니다. 매핑되지 않은 키를 누르면 모드가 꺼지고 그 키가 그대로 입력됩니다.

![flash hints](docs/flash-labels.png)

## 설치

VSIX로 설치합니다.

```sh
code --install-extension lazyvim-flash-vscode-0.1.0.vsix
```

또는 VS Code에서 **확장 → `...` → VSIX에서 설치**를 선택합니다.

## 시작하기

1. 편집기에서 `Ctrl+Alt+N` — 상태 표시줄에 `FLASH` / `NAV`가 켜집니다. 상태 표시줄 아이템을 클릭해도 토글됩니다.
2. `s` → 검색어 입력 → 라벨 문자 입력. `Enter`는 가장 가까운 매치, `Esc`는 취소.
3. `Esc`로 내비게이션을 끕니다.

내비게이션 없이 쓰고 싶으면 `Ctrl+Alt+S`(flash), `Ctrl+Alt+F`(퍼지 flash), `Ctrl+Alt+O`(앵커 교환)를 바로 쓸 수 있습니다.

## 키맵

| 키 | 동작 |
| --- | --- |
| `s` / `S` | flash 점프 / 퍼지 flash 점프 |
| `f` `F` `t` `T` + 문자 | 문자 flash (앞/뒤, till) |
| `;` / `,` | 마지막 문자 flash 반복 (같은/반대 방향) |
| `*` | 커서 아래 단어로 flash |
| `Esc` | flash 취소 → 비주얼 해제 → 내비게이션 끄기 |
| `Enter` (flash) | 가장 가까운 매치로 점프 |
| `Backspace` (flash) | 검색어 한 글자 삭제 (빈 검색어면 취소) |
| `Shift`+라벨 (flash) | 해당 매치에 커서 추가, flash 유지 |
| `o` | 선택 앵커 ↔ 커서 교환 |
| `v` / `V` | 문자 선택 / 줄 선택 |
| `h j k l w b e` | 이동 (비주얼에서는 선택 확장) |
| `0` `^` `$` `gg` `G` | 줄/문서 이동 |
| `Ctrl+d` / `Ctrl+u` | 반 페이지 |
| `Ctrl+Alt+N` | 내비게이션 모드 토글 |
| `Ctrl+Alt+S` / `Ctrl+Alt+F` | 어디서나 flash / 퍼지 flash |
| `Ctrl+Alt+O` | 어디서나 앵커 교환 |

## 설정

| 설정 | 기본값 | 설명 |
| --- | --- | --- |
| `lazyvimFlash.labelCharset` | `asdfghjklqwertyuiopzxcvbnm` | 힌트 라벨 문자 순서 |
| `lazyvimFlash.smartCase` | `true` | 대문자 포함 검색어만 대소문자 구분 |
| `lazyvimFlash.autoExitNavOnUnmappedKey` | `true` | 매핑 없는 키 입력 시 모드 종료 후 입력 |
| `lazyvimFlash.showStatusBar` | `true` | 상태 표시줄 아이템 표시 |

## 테스트

실제 VS Code 확장 호스트에서 도는 통합 테스트와 실제 데스크톱 UI 스크린샷 검증이 포함되어 있습니다.

```sh
npm install
npm run test:unit          # 검색/라벨/퍼지 단위 테스트 (node:test)
npm run test:integration   # VS Code 확장 호스트 E2E (xvfb 자동)
npm run test:ui            # 데스크톱 UI 스크린샷 (Playwright CDP, xdotool 폴백)
```

- 픽스처: `tests/fixtures/sample.ts`
- 아티팩트: `tests/integration/artifacts/report.json`, `tests/ui/artifacts/*.png`
- VS Code 다운로드 캐시: `.vscode-test/` (gitignore)

## 제한

- Vim 전체가 아닙니다: insert/operator/count/register/mark/macro/블록 비주얼은 없습니다.
- VSCodeVim처럼 `type` 명령을 가로채므로 두 확장을 동시에 켜면 충돌합니다.
- "보이는 영역"만 검색합니다(스크롤 밖 텍스트는 대상 아님).
- 편집 단축키(`Ctrl+V` 등)는 막지 않습니다. 내비게이션 중 실수로 문서를 바꾸지 않도록 매핑되지 않은 문자 키는 모드를 끄고 입력됩니다.
- `*`는 줄 끝(커서가 EOL)에서 커서 앞 단어로 동작합니다.

## 라이선스

MIT. 아이콘과 이름은 [lazyvim-flash-chrome](https://github.com/Leewonchan14/lazyvim-flash-chrome)에서 이어집니다.
