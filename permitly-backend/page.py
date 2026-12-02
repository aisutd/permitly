"""
page.py
=======
The web page served at GET /: two tabs, "Risk check" (POST /classify) and "Ask the statutes" (POST /ask).
The HTML lives in web/index.html (the frontend team can open or reuse that file directly).
"""

from pathlib import Path

PAGE = (Path(__file__).resolve().parent / "web" / "index.html").read_text(encoding="utf-8")
