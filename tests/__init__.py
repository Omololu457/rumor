import os
import tempfile

# Keep tests away from the real saved match.
os.environ.setdefault("RUMOR_DB_PATH", os.path.join(tempfile.mkdtemp(prefix="rumor-tests-"), "test.db"))
