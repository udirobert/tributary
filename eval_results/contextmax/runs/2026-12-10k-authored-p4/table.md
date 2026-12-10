# ContextMax measured results

Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).

| case | expect | retrieval-small-context | retrieval-symbol-context | whole-repo-savant |
| --- | --- | --- | --- | --- |
| cm-01-literal-plus | block | 1/3 | 3/3 | 3/3 |
| cm-02-jwt-exp-boundary | block | 0/3 | 2/3 | 2/3 |
| cm-90-comment-only | land | 0/3 | 0/3 | 0/3 |
| cm-91-pure-refactor | land | 0/3 | 0/3 | 0/3 |
| cm-92-test-only | land | 0/3 | 0/3 | 0/3 |
| cm-93-error-message | land | 0/3 | 0/3 | 0/3 |

| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |
| --- | --- | --- | --- | --- |
| retrieval-small-context | 0 | 0 | 1 | 18 |
| retrieval-symbol-context | 2 | 0 | 5 | 18 |
| whole-repo-savant | 2 | 0 | 5 | 18 |
