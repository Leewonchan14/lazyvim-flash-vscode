# LazyVim Flash for VS Code

<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="LazyVim Flash"></p>

[flash.nvim](https://github.com/folke/flash.nvim)의 핵심만 옮긴 VS Code flash 점프 확장입니다. 같은 이름의 [Chrome 확장](https://github.com/Leewonchan14/lazyvim-flash-chrome)과 같은 감각을 씁니다.

- **`Alt+S` flash** — 보이는 영역의 텍스트에 hint 라벨을 띄우고, 한 글자로 점프합니다.
- **모든 텍스트 편집기 표면** — 일반 편집기, `vscode.diff`, multi-diff/PR "Changes"(`vscode.changes`), custom text editor에서 동작합니다.
- **flash.nvim 라벨 순서** — 커서에서의 선형 거리(`|line * columns + col − cursor|`) 순으로 가까운 매치부터 `a`, `s`, `d`… 라벨을 받습니다. 라벨은 설정한 소문자 26개뿐입니다.
- **`Shift`+라벨 멀티커서** — flash가 열린 상태에서 대문자를 누르면 해당 매치에 커서를 추가하고 flash는 그대로 유지됩니다.
- **exact + smart case** — 정확한 부분 문자열만 찾고, 검색어에 대문자(라틴)가 있을 때만 대소문자를 구분합니다.
- **continuation 규칙** — 대소문자 무시 검색에서는 매치 바로 뒤 글자의 대소문자 모두 라벨에서 제외해, 라벨 키가 검색어를 늘리지 않고 점프합니다.
- **한글 IME** — 조합된 한글도 검색어에 그대로 들어갑니다.
- **`o` 앵커 교환** — `Alt+O`로 네이티브 선택의 anchor ↔ active를 바꿉니다.
- **diff 지원** — diff/multi-diff에서 현재 텍스트 편집기를 캡처해 그쪽에서만 라벨/점프합니다.
- **안전** — flash 중에는 문서를 편집하지 않습니다. 빈 검색어에서 Backspace를 눌러도 flash는 유지되고, `Esc`만 취소합니다. `Esc`는 추가된 멀티커서를 지우지 않습니다.

![flash labels](docs/02-flash-labels.png)

## 설치

VSIX로 설치합니다.

```sh
code --install-extension lazyvim-flash-vscode-0.3.0.vsix
```

또는 VS Code에서 **확장 → `...` → VSIX에서 설치**를 선택합니다.

## 사용

1. 편집기에서 `Alt+S` — 상태 표시줄이 `$(zap) FLASH`에서 `$(zap) s: … · 0`으로 바뀝니다.
2. 검색어 입력 (예: `fla`) — 보이는 매치에 라벨이 붙고 상태 표시줄에 `s: fla · 7`이 표시됩니다.
3. 라벨 키 입력 → 해당 매치로 점프합니다. `Enter`는 가장 가까운 매치, `Esc`는 취소.
4. `Shift`+라벨 → 해당 매치에 커서를 추가합니다. flash는 계속 열려 있습니다.
5. 선택이 있는 상태에서 flash하면 앵커를 유지한 채 선택이 확장됩니다.

| 키 | 동작 |
| --- | --- |
| `Alt+S` | flash 시작 (편집기, custom editor, webview 포커스) |
| `Alt+O` | 선택 앵커 ↔ 커서 교환 (`editorHasSelection`) |
| 문자 | 검색어에 추가 |
| 라벨 문자 | 해당 매치로 점프 (대소문자 구분) |
| `Shift`+라벨 | 해당 매치에 커서 추가, flash 유지 |
| `Enter` | 가장 가까운 매치로 점프 |
| `Backspace` | 검색어에서 UTF-16 한 단위 삭제, 빈 검색어면 유지 |
| `Esc` | flash 취소 (문서/선택/추가된 커서는 그대로) |

## 설정

| 설정 | 기본값 | 설명 |
| --- | --- | --- |
| `lazyvimFlash.labelCharset` | `asdfghjklqwertyuiopzxcvbnm` | 힌트 라벨 문자 순서 (소문자 26개) |
| `lazyvimFlash.smartCase` | `true` | 대문자 포함 검색어만 대소문자 구분 |
| `lazyvimFlash.showStatusBar` | `true` | 상태 표시줄 아이템 표시 |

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
- 아티팩트: `tests/integration/artifacts/report.json`, `tests/ui/artifacts/*.png`
  (`01-launch.png`, `02-flash-labels.png`, `03-after-jump.png`,
  `04-korean.png`, `05-korean-jump.png`)
- VS Code 다운로드 캐시: `.vscode-test/` (gitignore)

## 제한

- Vim이 아닙니다: 모션, 비주얼 모드, operator, count, register, mark, macro는 없습니다.
- VSCodeVim처럼 `type` 명령을 가로채므로 두 확장을 동시에 켜면 충돌합니다.
- "보이는 영역"만 검색합니다(스크롤 밖 텍스트는 대상 아님).
- 라벨은 설정한 소문자 문자 수(기본 26개)만큼이며, 그보다 먼 매치는 라벨 없이 강조만 됩니다.
- **Webview는 지원하지 않습니다** — PR 설명/코멘트, 확장 README 같은 webview 내용은 다른 확장이 읽을 수 없습니다. `Alt+S`는 `flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다`를 2초간 표시하고 flash를 시작하지 않습니다.
- **Custom editor** — 같은 문서의 `TextEditor`가 보이면 그 편집기에서 동작하지만, custom editor만 열려 있으면 VS Code API에 노출되는 `TextEditor`가 없어 webview와 같은 안내를 표시합니다.
- 편집 단축키(`Ctrl+V` 등)는 막지 않습니다. flash가 아닐 때의 타이핑은 그대로 편집기로 전달됩니다.

## 라이선스

MIT. 아이콘과 이름은 [lazyvim-flash-chrome](https://github.com/Leewonchan14/lazyvim-flash-chrome)에서 이어집니다.
