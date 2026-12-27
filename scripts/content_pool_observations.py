"""Compatibility shim for the shared strict ContentPools observation decoder."""
import importlib.util
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "_lgt_content_pool_decoder",
    Path(__file__).resolve().parents[1] / "server" / "content_pool_observations.py",
)
_decoder = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_decoder)
CONTENT_POOLS_SECTION = _decoder.CONTENT_POOLS_SECTION
read_content_pool_observations = _decoder.read_content_pool_observations
