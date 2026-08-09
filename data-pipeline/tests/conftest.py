"""Make pipeline modules importable when pytest is run from the repository root."""

from pathlib import Path
import sys


PIPELINE_DIR = Path(__file__).resolve().parents[1]
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))
