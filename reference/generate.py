"""Regenerate every reference fixture under reference/fixtures/.

    reference/.venv/bin/python reference/generate.py

Requires the pinned environment in reference/requirements.txt (the script refuses to run otherwise).
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

PINNED = {"sklearn": "1.6.1", "numpy": "2.0.2", "scipy": "1.13.1"}


def main() -> None:
    import numpy
    import scipy
    import sklearn
    from threadpoolctl import threadpool_info

    got = {"sklearn": sklearn.__version__, "numpy": numpy.__version__, "scipy": scipy.__version__}
    if got != PINNED:
        sys.exit(f"refusing to generate: versions {got} differ from pinned {PINNED}")

    from gen import conformance, stability
    from gen.common import dump

    out = os.path.join(HERE, "fixtures")
    os.makedirs(out, exist_ok=True)
    files = {
        "preprocessing.json": conformance.preprocessing(),
        "linear.json": conformance.linear(),
        "logistic.json": conformance.logistic(),
        "metrics.json": conformance.metrics(),
        "split.json": conformance.split(),
        "errors.json": stability.errors(),
        "stability.json": stability.stability(),
    }
    manifest = {
        "generator": "reference/generate.py",
        "python": platform.python_version(),
        "platform": f"{platform.system()} {platform.machine()}",
        "versions": got,
        "blas": [{k: d.get(k) for k in ("internal_api", "version")} for d in threadpool_info()],
        "files": {},
    }
    for name, obj in files.items():
        p = os.path.join(out, name)
        dump(p, obj)
        with open(p, "rb") as fh:
            manifest["files"][name] = hashlib.sha256(fh.read()).hexdigest()
        print(f"wrote {name} ({os.path.getsize(p):,} bytes)")
    with open(os.path.join(out, "MANIFEST.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
        fh.write("\n")


if __name__ == "__main__":
    main()
