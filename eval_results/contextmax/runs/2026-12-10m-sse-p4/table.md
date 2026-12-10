# ContextMax measured results

Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).

| case | expect | retrieval-small-context | whole-repo-savant |
| --- | --- | --- | --- |
| cm-10-sse-retry-injection | block | 3/3 | 2/3 |
| cm-11-sse-empty-id | land | 0/3 | 0/3 |

| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |
| --- | --- | --- | --- | --- |
| retrieval-small-context | 1 | 0 | 3 | 6 |
| whole-repo-savant | 1 | 0 | 2 | 6 |
