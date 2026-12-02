import argparse
from pathlib import Path
import re
import shutil


ROOT_URL = {
    ".html": re.compile(rb"""(\b(?:href|src|data-src)\s*=\s*["'])/(?!/)""", re.I),
    ".css": re.compile(rb"""(\burl\(\s*["']?)/(?!/)""", re.I),
    ".js": re.compile(rb"""(["'`])/(?=(?:api|app|brand)/)"""),
}


def build(source, output, base_path):
    prefix = base_path.rstrip("/").encode("ascii")
    output.mkdir(parents=True)

    for path in sorted(source.rglob("*")):
        if not path.is_file():
            continue
        destination = output / path.relative_to(source)
        destination.parent.mkdir(parents=True, exist_ok=True)

        pattern = ROOT_URL.get(path.suffix)
        if pattern and prefix:
            data = pattern.sub(lambda match: match[1] + prefix + b"/", path.read_bytes())
            destination.write_bytes(data)
        else:
            shutil.copyfile(path, destination)

    (output / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Publish the captured site under a GitHub Pages project path.")
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("base_path")
    args = parser.parse_args()
    build(args.source, args.output, args.base_path)
