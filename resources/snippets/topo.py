from collections import deque


def topo(g):
    degree = [0] * len(g)
    for edges in g:
        for v in edges:
            degree[v] += 1
    q = deque(i for i, d in enumerate(degree) if d == 0)
    order = []
    while q:
        u = q.popleft()
        order.append(u)
        for v in g[u]:
            degree[v] -= 1
            if not degree[v]:
                q.append(v)
    return order if len(order) == len(g) else None
