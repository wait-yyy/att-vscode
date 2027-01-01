struct Trie {
    struct Node {
        int next[26] = {};
        int ends = 0;
    };
    vector<Node> nodes{Node{}};
    void insert(const string& s) {
        int u = 0;
        for (char c : s) {
            int i = c - 'a';
            if (!nodes[u].next[i]) {
                nodes[u].next[i] = nodes.size();
                nodes.emplace_back();
            }
            u = nodes[u].next[i];
        }
        ++nodes[u].ends;
    }
    int count(const string& s) const {
        int u = 0;
        for (char c : s) {
            u = nodes[u].next[c - 'a'];
            if (!u) return 0;
        }
        return nodes[u].ends;
    }
};
