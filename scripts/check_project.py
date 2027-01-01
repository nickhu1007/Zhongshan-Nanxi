"""Read-only Nanxi handoff checks. Run with Python 3.9+ and Git."""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ("AGENTS.md", "PROJECT_STATUS.md", "MODULE_INDEX.md")
HEADINGS = ("目前版本", "架構", "已完成功能", "重要決策", "已知問題", "下一步")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8")


def check():
    if len(sys.argv) > 2:
        sys.exit("用法：python3 scripts/check_project.py [起始提交]")
    ref = sys.argv[1] if len(sys.argv) == 2 else "HEAD"
    base = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").strip()
    names = set(git("diff", "--no-renames", "--name-only", "-z", base, "--").split("\0"))
    names.update(git("ls-files", "--others", "--exclude-standard", "-z").split("\0"))
    names.discard("")
    errors = []
    for name in DOCS:
        path = ROOT / name
        if not path.is_file():
            errors.append("缺少 " + name)
            continue
        body = path.read_text(encoding="utf-8")
        if name == "PROJECT_STATUS.md":
            sections = re.findall(r"^## (.+)$", body, re.M)
            if sorted(sections) != sorted(HEADINGS):
                errors.append("進度文件須保留六個指定段落，各一次")
        for link in re.findall(r"\]\(([^)\s]+)\)", body):
            target = link.split("#")[0]
            if not target or "://" in target or target.startswith("mailto:"):
                continue
            dest = (ROOT / target).resolve()
            if ROOT not in dest.parents or not dest.exists():
                errors.append(f"{name} 連結失效或超出專案：{target}")
    for name in sorted(names):
        file = ROOT / name
        if not file.exists():
            continue
        leaf = file.name.lower()
        if (leaf == ".env" or leaf.startswith(".env.") and leaf != ".env.example"
                or leaf.endswith((".pem", ".key", ".p12", ".pfx", ".dump", ".sqlite", ".sqlite3"))
                or leaf in {"id_rsa", "id_ed25519", "credentials.json"}):
            errors.append("請隔離疑似機密或資料備份：" + name)
    if subprocess.run(["git", "diff", "--check", base, "--"], cwd=ROOT).returncode:
        errors.append("請檢查 Git 差異")
    print(f"起點 {base[:10]}，異動 {len(names)} 個路徑")
    if names and "PROJECT_STATUS.md" not in names:
        print("提醒：核對進度是否需要更新")
    if names.intersection({"staff-lab.html", "preview.html", "index.html"}):
        print("提醒：依 MODULE_INDEX.md 核對頁面、前後台相依功能及資料相容性")
    if errors:
        sys.exit("\n".join(errors))
    print("交接檢查通過。仍需人工審查與功能驗收。")


if __name__ == "__main__":
    try:
        check()
    except (OSError, subprocess.CalledProcessError, UnicodeError) as exc:
        sys.exit(f"檢查未完成：{exc}")
