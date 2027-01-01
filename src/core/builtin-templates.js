'use strict';

const { DEFAULT_TEMPLATES } = require('./workspace');

function templates() {
  const list = [];
  function add(language, key, name, description, code) {
    list.push({ id: 'builtin.template.' + language + '.' + key, kind: 'template', language, name,
      description, category: '竞赛模板', code: code.trimEnd() + '\n' });
  }
  for (const [language, name] of Object.entries({ cpp: 'C++ 基础竞赛', c: 'C 基础竞赛', python: 'Python 基础输入输出', java: 'Java 标准 Main' })) {
    add(language, 'base', name, 'ATT 默认框架', DEFAULT_TEMPLATES[language]);
  }
  const cpp = DEFAULT_TEMPLATES.cpp;
  add('cpp', 'cases', '多组测试', '首行输入测试组数，逐组调用 solve', cpp.replace('// cin >> T;', 'if (!(cin >> T) || T < 0) return 0;'));
  add('cpp', 'io', '快速输入输出', '关闭流同步，读到文件末尾', `#include <iostream>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    long long x;
    while (cin >> x) {
        // 处理一个数据
        cout << x << '\\n';
    }
    return 0;
}`);
  add('cpp', 'utils', '常用类型与工具函数', '64 位整数、数对和最值更新', cpp.replace('void solve()', `using i64 = long long;
using Point = pair<i64, i64>;

template<class T> bool chmin(T& a, const T& b) {
    if (a <= b) return false;
    a = b;
    return true;
}

template<class T> bool chmax(T& a, const T& b) {
    if (a >= b) return false;
    a = b;
    return true;
}

void solve()`));
  add('cpp', 'cf', 'Codeforces', '按组读入数组，局部变量逐组重建', `#include <iostream>
#include <vector>
using namespace std;

void solve() {
    int n;
    if (!(cin >> n) || n < 0) return;
    vector<long long> a(n);
    for (auto& x : a) cin >> x;
    // 在这里处理数组
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int t;
    if (cin >> t) {
        for (int i = 0; i < t; ++i) solve();
    }
    return 0;
}`);
  add('c', 'cases', 'C 多组测试', 'scanf 读取组数', `#include <stdio.h>

static void solve(void) {
    /* 处理一组输入 */
}

int main(void) {
    int t;
    if (scanf("%d", &t) != 1) return 0;
    for (int i = 0; i < t; ++i) solve();
    return 0;
}`);
  add('python', 'io', 'Python 快速输入', '使用缓冲区逐行读整数', `import sys


def solve():
    for line in sys.stdin.buffer:
        values = list(map(int, line.split()))
        # 在这里处理每行整数


if __name__ == "__main__":
    solve()`);
  add('python', 'cases', 'Python 多组测试', '按组调用 solve', DEFAULT_TEMPLATES.python.replace('    solve()', '    for _ in range(int(sys.stdin.readline() or 0)):\n        solve()'));
  add('java', 'io', 'BufferedReader 快速输入', '逐行分词，无需第三方库', `import java.io.*;
import java.util.StringTokenizer;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        String line;
        while ((line = in.readLine()) != null) {
            StringTokenizer tokens = new StringTokenizer(line);
            while (tokens.hasMoreTokens()) {
                String value = tokens.nextToken();
                // 处理一个字段
            }
        }
    }
}`);
  return list;
}

module.exports = { templates };
