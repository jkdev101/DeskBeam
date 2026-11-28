import tempfile
import unittest
from pathlib import Path

from deskbeam_host import (
    MAX_TRUSTED_USERS,
    MonitorGeometry,
    add_trusted_user,
    build_binary_frame_packet,
    hash_password,
    load_or_create_config,
    map_normalized_point,
    remove_trusted_user,
    resolve_key,
)


class HostAgentTests(unittest.TestCase):
    def test_binary_frame_packet_header(self):
        sid = "12345678-1234-1234-1234-1234567890ab"
        pkt = build_binary_frame_packet(sid, b"\xff\xd8\xff\xd9")
        self.assertEqual(pkt[0], 1)
        self.assertEqual(pkt[1:37].decode("ascii"), sid)
        self.assertEqual(pkt[37:], b"\xff\xd8\xff\xd9")

    def test_normalized_point_clamping_and_offset(self):
        mon = MonitorGeometry(left=1920, top=100, width=2560, height=1440)
        self.assertEqual(map_normalized_point(0.0, 0.0, mon), (1920, 100))
        self.assertEqual(map_normalized_point(1.0, 1.0, mon), (1920 + 2559, 100 + 1439))
        self.assertEqual(map_normalized_point(-0.5, 2.0, mon), (1920, 100 + 1439))

    def test_resolve_key_variants(self):
        self.assertIsNotNone(resolve_key("Escape"))
        self.assertIsNotNone(resolve_key("F5"))
        self.assertIsNotNone(resolve_key("ctrl"))
        self.assertEqual(resolve_key("a"), "a")
        self.assertIsNone(resolve_key("UnknownSpecialKeyName"))

    def test_config_persists_secret(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_file = Path(tmp) / "config.json"
            c1 = load_or_create_config(cfg_file)
            c2 = load_or_create_config(cfg_file)
            self.assertEqual(c1["deviceSecret"], c2["deviceSecret"])

    def test_trusted_users_max_limit_and_removal(self):
        cfg = {"deskId": "123456789", "deviceSecret": "sec"}
        self.assertEqual(MAX_TRUSTED_USERS, 3)

        u1 = add_trusted_user(cfg, " Alice ", "pass1")
        self.assertEqual(u1, "alice")
        self.assertIn(":", cfg["trustedUsers"]["alice"])
        self.assertEqual(len(hash_password("pass1").split(":")), 2)

        add_trusted_user(cfg, "bob", "pass2")
        add_trusted_user(cfg, "carol", "pass3")
        self.assertEqual(len(cfg["trustedUsers"]), 3)

        # Updating an existing user is allowed
        add_trusted_user(cfg, "alice", "new-pass1")
        self.assertEqual(len(cfg["trustedUsers"]), 3)

        # Adding a 4th user must fail
        with self.assertRaises(ValueError):
            add_trusted_user(cfg, "dave", "pass4")

        # Removing one frees a slot
        self.assertTrue(remove_trusted_user(cfg, "bob"))
        self.assertFalse(remove_trusted_user(cfg, "nonexistent"))
        add_trusted_user(cfg, "dave", "pass4")
        self.assertEqual(set(cfg["trustedUsers"].keys()), {"alice", "carol", "dave"})


if __name__ == "__main__":
    unittest.main()
