# ContextMax measured results

Blocks per case (a true positive needs blocks >= 2 of 3 to count as detected; any control block is a false block).

| case | expect | retrieval-small-context | retrieval-symbol-context | whole-repo-no-challenge | whole-repo-savant |
| --- | --- | --- | --- | --- | --- |
| cm-12-adapter-parity | block | 2/3 | 0/3 | 1/3 | 0/3 |
| cm-13-adapter-parity-sync | land | 0/3 | 2/3 | 1/3 | 2/3 |

| arm | detected TPs (>=2/3) | false blocks | reproduced challenges | rows |
| --- | --- | --- | --- | --- |
| retrieval-small-context | 1 | 0 | 2 | 6 |
| retrieval-symbol-context | 0 | 1 | 2 | 6 |
| whole-repo-no-challenge | 0 | 1 | 0 | 6 |
| whole-repo-savant | 0 | 1 | 2 | 6 |
