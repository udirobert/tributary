# ContextMax measured results

Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).

| case | expect | git-only | retrieval-small-context | whole-repo-no-challenge | whole-repo-savant |
| --- | --- | --- | --- | --- | --- |
| cm-10-sse-retry-injection | block | 0/1 | 3/3 | 2/3 | 2/3 |
| cm-11-sse-empty-id | land | 0/1 | 0/3 | 0/3 | 0/3 |

| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |
| --- | --- | --- | --- | --- |
| git-only | 0 | 0 | 0 | 2 |
| retrieval-small-context | 1 | 0 | 3 | 6 |
| whole-repo-no-challenge | 1 | 0 | 0 | 6 |
| whole-repo-savant | 1 | 0 | 2 | 6 |
