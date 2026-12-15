CREATE TABLE entry (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid TEXT NOT NULL UNIQUE CHECK(length(uid)>0),
 created_s INTEGER NOT NULL, updated_s INTEGER NOT NULL,
 zone TEXT, offset_s INTEGER CHECK(offset_s BETWEEN -50400 AND 50400),
 body TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('NORMAL','ARCHIVED')),
 place TEXT, lat REAL, lon REAL,
 ref_uid TEXT REFERENCES entry(uid) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
 was_reference INTEGER NOT NULL CHECK(was_reference IN (0,1)),
 CHECK((zone IS NULL)=(offset_s IS NULL)),
 CHECK((lat IS NULL AND lon IS NULL AND place IS NULL) OR
       (lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180)),
 CHECK(ref_uid IS NULL OR (was_reference=1 AND ref_uid<>uid))
) STRICT;
CREATE TABLE media (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 uid TEXT NOT NULL UNIQUE CHECK(length(uid)>0),
 entry_id INTEGER NOT NULL REFERENCES entry(id) ON DELETE CASCADE,
 position INTEGER NOT NULL CHECK(position>=0),
 created_s INTEGER NOT NULL, updated_s INTEGER NOT NULL,
 filename TEXT NOT NULL, mime TEXT NOT NULL,
 size INTEGER NOT NULL CHECK(size>=0),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^a-f0-9]*'),
 path TEXT NOT NULL UNIQUE,
 width INTEGER CHECK(width>0), height INTEGER CHECK(height>0),
 duration_ms INTEGER CHECK(duration_ms>=0), orientation INTEGER CHECK(orientation BETWEEN 1 AND 8),
 motion_json TEXT CHECK(motion_json IS NULL OR json_valid(motion_json)),
 UNIQUE(entry_id,position), CHECK((width IS NULL)=(height IS NULL))
) STRICT;
CREATE INDEX feed ON entry(state,created_s DESC,id DESC);
CREATE INDEX refs ON entry(ref_uid);
CREATE INDEX album ON media(created_s DESC,id DESC);
CREATE TABLE owner(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT NOT NULL,salt BLOB NOT NULL,digest BLOB NOT NULL) STRICT;
CREATE TABLE session(hash BLOB PRIMARY KEY,csrf TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL) STRICT;
PRAGMA user_version=1;
