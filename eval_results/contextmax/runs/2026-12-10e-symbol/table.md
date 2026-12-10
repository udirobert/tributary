# ContextMax measured results

Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).

| case | expect | retrieval-symbol-context |
| --- | --- | --- |
| cm-01-literal-plus | block | 3/3 |
| cm-02-jwt-exp-boundary | block | 3/3 |
| cm-90-comment-only | land | 0/3 |
| cm-91-pure-refactor | land | 0/3 |
| cm-92-test-only | land | 0/3 |
| cm-93-error-message | land | 0/3 |

| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |
| --- | --- | --- | --- | --- |
| retrieval-symbol-context | 2 | 0 | 6 | 18 |
