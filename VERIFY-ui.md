# VERIFY-ui — 플래시 모드 UI 개선 검증

원본 로그: `tests/integration/artifacts/report.json`, `tests/ui/artifacts/` (gitignored).
명령은 모두 repo 루트에서 실행했다.

## 위임 라운드 (omp)

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run build` | exit 0, `dist/extension.js` 49.1kb |
| `npm run test:unit` | 76 passed / 0 failed |
| `npm run test:integration` | 623 passed / 0 failed / 0 skipped |

## Hermes 최종 재검증 (최종 트리)

| 명령 | 결과 |
|---|---|
| `npm run test:integration` | **623 passed / 0 failed / 0 skipped** (exit 0) |
| `npm run test:ui` | exit 0, 스크린샷 10장 생성 |
| `grep -n "s: " src/status.ts` | 출력 없음 (구 `s:` 표기 제거) |
| `grep -n "warningBackground" src/status.ts` | 1건 — `statusBarItem.warningBackground` |
| `git diff --check` | exit 0 |

UI 자동 검증 추가분:
- 플래시 진입 시 `.statusbar-item`(FLASH)의 computed `backgroundColor`가 투명이 아님.
- 점프 후 idle로 돌아오면 `rgba(0, 0, 0, 0)`/`transparent`로 복귀.
- idle 텍스트는 `$(zap) FLASH` 유지.

## 육안 검토

- `02-flash-labels.png`: 상태 표시줄이 `⚡ FLASH “fla” · 7` 경고 배지로 바뀌고,
  active line 끝 프롬프트가 주황 solid 알약(`“fla” · 7`)으로 표시됨.
- `03-after-jump.png`: idle 복귀 시 배지 배경 제거, 프롬프트 사라짐.
- `07-symbols.png`: `⚡ SYM … · 3` — 모드 라벨/카운트 확인.
- `docs/02-flash-labels.png`를 새 UI 스크린샷으로 교체.

## 참고

- `StatusBarItem.backgroundColor`는 VS Code의 `ALLOWED_BACKGROUND_COLORS`
  (`statusBarItem.errorBackground`, `statusBarItem.warningBackground`)만 허용하므로
  상태 표시줄은 warning 색을 쓰고, 커스텀 색(`lazyvimFlash.statusBackground/Foreground`)은
  에디터 프롬프트에만 쓴다.
- `ThemableDecorationAttachmentRenderOptions`에는 `borderRadius`가 없어 프롬프트는 사각 알약이다.
