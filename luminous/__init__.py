"""LUMINOUS — AI-directed sound-to-light for DJ sets.

Based on Amadeus DMX. The engine lives in ``amadeus``; this package provides the
LUMINOUS command line entry point (``luminous`` / ``python -m luminous``).
"""

from amadeus.cli import main

__all__ = ["main"]
