# SPEC — 한글 조합 중 라벨 점프 뒤 남은 조합 이벤트가 문서를 편집하는 문제 수정

Status: 구현 명세. 대상 repo `~/projects/lazyvim-flash-vscode`, 작업 트리 `~/projects/lazyvim-flash-vscode-wt/hangul-label`
(브랜치 `fix/hangul-label-doc`, 기준 `origin/main` `e633ae8` = **v0.5.4**).
금지: 버전 범프, `git commit/push/rebase/reset/amend`, 이 명세의 §4 파일 소유권 표에 없는 파일 편집,
명세에 없는 동작 변경. (테스트·검증만 실행한다.)

## 0. 배경 / 재현 (v0.5.4에서 실제로 재현됨)

v0.5.4는 "한글 조합 중 라벨 점프"와 "조합 중 flash가 끝난 뒤의 문서 편집 방지"를 넣었다:
`pendingCompositionKey` + 250ms `COMPOSITION_LABEL_HOLD_MS` 타이머로 점프하고, 점프 시
`drainComposition()`이 `drainingComposition = true`를 세워 남은 조합 이벤트를 삼킨다.

그런데 v0.5.4의 drain은 다음 세 가지 "남은 조합 이벤트"를 문서로 흘린다. 셋 다 작업 트리에서
통합 테스트로 재현했다(기대: 문서 무변경, 실제: 문서가 바뀜).

1. **점프 뒤 한글 `type`**: flash 중 `compositionStart` → `replacePreviousChar {text:'ㅁ', replaceCharCnt:0}`
   → 250ms 홀드 타이머로 라벨 `a`로 점프(`phase='off'`, `drainingComposition=true`) 후
   `type {text:'ㅁ'}` 명령이 오면 `handleType`의 비-flash 경로가
   `this.drainingComposition = false;` 로 drain을 풀고 `default:type` 을 호출해 문서에 `ㅁ`가 들어간다.
   재현 결과: `'한글 값 밥'` → `'ㅁ글 값 밥'`.
2. **`compositionEnd` 뒤 남은 `replacePreviousChar`**: 점프 후 `compositionEnd` 가 오면
   `handleCompositionEnd`가 drain을 **풀고** 삼키기만 한다. 그 뒤 같은 조합의 커밋 델타
   `replacePreviousChar {text:'ㅁonst beta = ', replaceCharCnt:13}` 가 오면 drain이 이미 꺼져
   `default:replacePreviousChar` 로 전달되어 문서 13글자가 통째로 바뀐다.
   (실제 VS Code 1.151 EditContext 세션에서 점프 뒤 이 모양의 명령이 그대로 관측됐다:
   `replacePreviousChar {"text":"ㅁonst beta = ","replaceCharCnt":13}`.)
3. **`compositionEnd` 뒤 남은 `compositionType`**: 점프 후 `compositionEnd` →
   `compositionType {text:'ㅁ', replacePrevCharCnt:0, replaceNextCharCnt:1, positionDelta:0}` 가 오면
   `handleCompositionType`이 drain이 꺼진 상태라 `default:compositionType` 을 호출해 문서가 바뀐다.
   재현 결과: `'한글 값 밥'` → `'ㅁ글 값 밥'`.

원인은 하나다: **drain 해제 조건이 너무 이르다.**
- `handleType` 비-flash 경로가 텍스트 종류와 무관하게 drain을 푼다(한글 `type`도 포함).
- `handleCompositionEnd` 가 drain을 즉시 푼다. 같은 조합의 커밋 델타(`replacePreviousChar`/`compositionType`)
  나 한글 `type` 이 `compositionEnd` **뒤에** 도착하는 순서를 막지 못한다.
새 조합(`compositionStart`)이나 한글 아닌 일반 타이핑만 drain을 풀어야 한다.

## 1. 새 계약 (핵심)

`drainingComposition` 이 `true` 인 동안(플래시가 조합 중에 끝난 직후) 비-flash 경로의 동작:

| 명령 | 조건 | 동작 |
| --- | --- | --- |
| `type` | `isHangulText(text)` (한글 포함) | **삼키고 drain 유지** (`return undefined`) |
| `type` | 한글 아님(라틴·숫자·기호 등), `text.length > 0` | drain 해제 후 `default:type` 그대로 전달 |
| `type` | `text === ''` | 아무것도 하지 않음(drain 상태 유지) |
| `compositionStart` | — | drain 해제 후 `default:compositionStart` 그대로 전달 |
| `compositionEnd` | — | **삼키고 drain 유지** (해제하지 않는다) |
| `replacePreviousChar` | — | **삼키고 drain 유지** (v0.5.4와 동일) |
| `compositionType` | — | **삼키고 drain 유지** (해제하지 않는다) |

- drain이 꺼진 뒤의 비-flash 동작은 v0.5.4와 완전히 동일해야 한다(`default:*` 전달).
- flash 중(`phase === 'flash'`)의 동작은 일절 바꾸지 않는다: `compositionStart`/`type`/`replacePreviousChar`/
  `compositionType`/`compositionEnd`의 조합 상태 머신, 250ms 홀드 타이머, `holdPendingKey`, `applyCompositionTail`,
  `drainComposition()`의 arming 조건(`compositionActive || composing`) 모두 그대로.
- `beginSession()`의 `this.drainingComposition = false;` 및 `dispose()`/`cancelFlash()` 등 기존 호출부도 그대로.
- `handleCompositionType`은 지금처럼 `phase === 'flash'` 이면 `handleReplacePreviousChar({text, replaceCharCnt: replacePrevCharCnt})`
  매핑을 유지한다. 비-flash에서 drain 중이면 위 표대로 삼킨다. 비-flash + drain 아님 → `default:compositionType`.

### 1.1 `src/extension.ts` 수정 지점 (현재 줄번호는 참고용)

- `handleType` 비-flash 경로(현재 252행):
  ```ts
  // 변경 후
  if (this.drainingComposition) {
    if (text.length === 0) return undefined;
    if (isHangulText(text)) return undefined;   // 남은 조합 커밋 — 문서로 보내지 않는다
    this.drainingComposition = false;
  }
  return vscode.commands.executeCommand('default:type', args ?? { text });
  ```
  (drain 중이 아니면 `drainingComposition = false` 대입은 무의미하므로 위처럼 drain일 때만 다룬다.)
- `handleCompositionEnd` 비-flash 경로(현재 284–287행):
  ```ts
  if (this.drainingComposition) return undefined;   // 해제하지 않는다
  ```
- `handleReplacePreviousChar` 비-flash 경로(현재 310행): `if (this.drainingComposition) return undefined;` 유지.
- `handleCompositionType`(현재 322–330행):
  ```ts
  if (this.phase === 'flash' && this.flash) {
    return this.handleReplacePreviousChar({
      text: args?.text,
      replaceCharCnt: args?.replacePrevCharCnt,
    });
  }
  if (this.drainingComposition) return undefined;   // 남은 조합 — 삼키고 유지
  return vscode.commands.executeCommand('default:compositionType', args);
  ```
- `handleCompositionStart` 비-flash 경로(현재 265행): `this.drainingComposition = false;` 유지(새 조합은 정상 입력).
- 주석: `drainingComposition` 필드 주석에 "drain은 새 `compositionStart` 또는 한글이 아닌 `type` 에서만 풀린다"를 명시.

## 2. 수용 기준 (통합 테스트 — `tests/integration/suite/feature.test.ts`)

아래 4개 테스트를 기존 v0.5.4 조합 테스트들(`korean IME composition mirrors…` / `lone-jamo composition jumps…`
근처) 뒤에 추가한다. 공통 셋업(모든 테스트 동일):

```ts
const content = '한글 값 밥';
const editor = await openScratch(content);
const dirtyAtEntry = editor.document.isDirty;
// setCursor(editor, 0, content.length); await tick(60);
// await exec('lazyvimFlash.flash'); await typeText(editor, 'gks');
// await exec('compositionStart');
// await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });
// assert.ok(await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }));
// ↑ 여기서 250ms 홀드 타이머로 라벨 a 점프가 끝나고 phase === 'off', drainingComposition === true
```
`finally` 에서는 기존 테스트처럼 `await escape(); await closeActiveEditor();`.

1. **`leftover Hangul type after a composing label jump is swallowed`**
   - 위 셋업 후 `await exec('type', { text: 'ㅁ' }); await tick();`
   - `assertScratchPristine(editor, content, dirtyAtEntry)` (문서 무변경)
   - 이어서 `await typeText(editor, 'X');` → `assert.equal(editor.document.getText(), \`X${content}\`)`
     (한글이 아닌 일반 타이핑은 drain을 풀고 정상 입력).
   - `assert.equal((await debugState()).phase, 'off')`.
2. **`compositionEnd then a leftover replacePreviousChar after a composing label jump is swallowed`**
   - 셋업 후 `await exec('compositionEnd');`
   - `await exec('replacePreviousChar', { text: 'ㅁonst beta = ', replaceCharCnt: 13 }); await tick();`
   - `assertScratchPristine(editor, content, dirtyAtEntry)`.
   - 이어서 `await typeText(editor, 'X');` → 문서가 `X${content}`.
3. **`compositionEnd then a leftover compositionType after a composing label jump is swallowed`**
   - 셋업 후 `await exec('compositionEnd');`
   - `await exec('compositionType', { text: 'ㅁ', replacePrevCharCnt: 0, replaceNextCharCnt: 1, positionDelta: 0 }); await tick();`
   - `assertScratchPristine(editor, content, dirtyAtEntry)`.
   - 이어서 `await exec('compositionStart'); await tick();` → `await typeText(editor, 'X');`
     → 문서가 `X${content}` (새 조합 시작은 drain을 풀고 정상 입력).
4. **`Hangul type stay swallowed until a fresh composition starts`**
   - 셋업 후 `await exec('type', { text: 'ㅁ' });` → `await exec('type', { text: '한' });` → `await exec('compositionEnd');`
     → `await tick();` → `assertScratchPristine(editor, content, dirtyAtEntry)` (연속 한글 `type` 과 그 뒤 `compositionEnd` 도 계속 삼킴).
   - `await exec('compositionStart'); await tick(); await typeText(editor, 'X');` → 문서가 `X${content}`.

기존 테스트는 수정하지 않는다(전부 그대로 통과해야 한다). 특히 v0.5.4의
`lone-jamo composition jumps to its label without compositionEnd` 는 `compositionEnd` 뒤 `typeText('X')` 가
`X${content}` 를 만드는지까지 단언하므로, 새 계약(비한글 `type` 이 drain 해제)에서도 그대로 통과해야 한다.
`Escape during composition keeps the rest of it out of the document` 도 그대로 통과해야 한다.

## 3. 수용 기준 (검증 명령) — 모두 실제 실행 출력을 `VERIFY.md` 에 붙인다

작업 트리 `~/projects/lazyvim-flash-vscode-wt/hangul-label` 에서:

```sh
npm run typecheck
npm run build
npm run test:unit
npm run test:integration     # 전체. 기대: passed 659, failed 0 (기존 655 + 신규 4)
npm run test:ui              # 10장 스크린샷, exit 0
```

- `VERIFY.md` 에 각 명령과 실제 출력(요약 줄 포함)·exit code를 기록한다. 통합 테스트 총계가 659가 아니면
  (예: 기존 수가 달랐다면) 실제 값과 차이를 그대로 적는다 — 숫자를 맞추려고 테스트를 지우거나 건너뛰지 마라.
- 실패가 있으면 코드를 고치고 다시 실행해 최종 green 출력만 남긴다.
- `git status --short` 결과가 `src/extension.ts`, `tests/integration/suite/feature.test.ts`, `VERIFY.md`
  세 파일만 보여야 한다(그 외 산출물·테스트 아티팩트 변경 금지; `tests/integration/artifacts/` 는 gitignored 인지 확인).

## 4. 파일 소유권 (이 목록 밖 파일은 절대 편집하지 않는다)

| 파일 | 허용 |
| --- | --- |
| `src/extension.ts` | 수정 — §1.1 의 drain 규칙만 |
| `tests/integration/suite/feature.test.ts` | 수정 — §2 의 테스트 4개 추가만 (기존 테스트 수정 금지) |
| `VERIFY.md` | 새로 작성 — §3 실행 출력 |

README/CHANGELOG/package.json/SPEC-*.md/버전 표면은 건드리지 않는다(릴리스·문서는 Hermes가 따로 커밋).

## 5. 금지 · 주의

- `git` 명령 실행 금지(commit/push/checkout 등 일절).
- `handleType` flash 경로·조합 상태 머신·홀드 타이머·`drainComposition` arming 조건 변경 금지.
- drain 해제를 `compositionEnd` 나 한글 `type` 에서 하지 말 것(그것이 이번 버그의 원인).
- `default:compositionType`/`default:replacePreviousChar` 전달 인자 형태를 바꾸지 말 것.
- 새 테스트가 drain 동작을 검증하지 않고 우연히 통과하지 않는지 확인: 수정 전 코드(v0.5.4)에서
  §2 테스트 1–4가 **실패**해야 정상이다(이미 확인됨: 최소 1·2·3은 v0.5.4에서 문서가 바뀌며 실패).
