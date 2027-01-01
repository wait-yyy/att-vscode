def dfs(g, s):
    seen = [False] * len(g)
    stack, order = [s], []
    while stack:
        u = stack.pop()
        if seen[u]:
            continue
        seen[u] = True
        order.append(u)
        stack.extend(v for v in reversed(g[u]) if not seen[v])
    return order
