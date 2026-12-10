// Node 26 resolves a directory argument to a module instead of scanning it,
// so `node --test tests/unit/` lands here. Import every unit test file.
import './exact.test.ts';
import './hangul.test.ts';
import './labels.test.ts';
import './hints.test.ts';
import './symbols.test.ts';
import './surfaces.test.ts';
