"""The web page served at "/" talks to the two contract endpoints and handles "no documents"."""


def test_page_is_served_and_uses_classify_and_ask(client):
    html = client.get("/").text
    assert "Check my business" in html and "Ask the statutes" in html and "Risk only" not in html
    assert '"/classify"' in html and '"/ask"' in html and "/assess" not in html


def test_page_shows_a_clear_message_when_there_are_no_documents(client):
    html = client.get("/").text
    assert "No documents found" in html and "d.found" in html


def test_page_never_writes_server_text_as_html(client):
    html = client.get("/").text
    assert "innerHTML" not in html                 # server text is only ever set with textContent
    assert "noopener" in html and "safeUrl" in html  # source links: http(s) only, new tab, no opener


def test_page_has_the_combined_risk_and_laws_tab(client):
    html = client.get("/").text
    assert "Check my business" in html and "detectStates" in html and "Promise.allSettled" in html
    assert "Risk level (from the classifier)" in html and "What the laws say (from the statutes)" in html
