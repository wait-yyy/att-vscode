from heapq import heappop, heappush


def dijkstra(g, s):
    dist = [float('inf')] * len(g)
    dist[s] = 0
    q = [(0, s)]
    while q:
        d, u = heappop(q)
        if d != dist[u]:
            continue
        for v, w in g[u]:
            if d + w < dist[v]:
                dist[v] = d + w
                heappush(q, (dist[v], v))
    return dist
