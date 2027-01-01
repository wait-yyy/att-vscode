import random
from itertools import accumulate

assert first_ge([], 1) == 0
assert prefix_sum([10**50, -1])[-1] == 10**50 - 1
assert sieve(1) == [] and sieve(11) == [2, 3, 5, 7, 11]
assert topo([[1], [0]]) is None and topo([[1], []]) == [0, 1]
assert lis([]) == 0 and lis([1,1]) == 1
rng = random.Random(574)
for _ in range(100):
    n = rng.randint(1, 20)
    a = [rng.randrange(-5, 5) for _ in range(n)]
    assert first_ge(sorted(a), 0) == sum(x < 0 for x in a)
    assert prefix_sum(a) == [0] + list(accumulate(a))
    dp = [1] * n
    for i in range(n):
        dp[i] = max([0] + [dp[j] for j in range(i) if a[j] < a[i]]) + 1
    assert lis(a) == max(dp)
    assert qpow(a[0], n, n) == pow(a[0], n, n)
    g = [[] for _ in range(n)]
    d = DSU(n)
    for i in range(n):
        u, v = rng.randrange(n), rng.randrange(n)
        g[u].append(v)
        g[v].append(u)
        d.unite(u, v)
    dist = bfs(g, 0)
    seen = {i for i in range(n) if d.find(i) == d.find(0)}
    assert seen == set(dfs(g, 0)) == {i for i in range(n) if dist[i] >= 0}
    weights = [[(j, 1) for j in row] for row in g]
    assert dijkstra(weights, 0) == [x if x >= 0 else float('inf') for x in dist]
