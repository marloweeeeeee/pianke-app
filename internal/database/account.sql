CREATE TABLE profile (
 id INTEGER PRIMARY KEY CHECK(id=1),
 handle BLOB NOT NULL CHECK(length(handle)=32),
 nickname TEXT NOT NULL DEFAULT '',
 bio TEXT NOT NULL DEFAULT '',
 avatar BLOB,
 theme TEXT NOT NULL DEFAULT 'system' CHECK(theme IN ('light','dark','system'))
) STRICT;
INSERT INTO profile(id,handle) VALUES(1,randomblob(32));
ALTER TABLE session ADD COLUMN device TEXT NOT NULL DEFAULT '未知设备';
CREATE TABLE passkey (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 rp TEXT NOT NULL,
 label TEXT NOT NULL,
 raw_id BLOB UNIQUE NOT NULL,
 credential BLOB NOT NULL,
 created INTEGER NOT NULL
) STRICT;
PRAGMA user_version=3;
