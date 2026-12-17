CREATE TABLE IF NOT EXISTS users (
  email VARCHAR(254) NOT NULL PRIMARY KEY,
  password VARCHAR(255) NOT NULL,
  utype VARCHAR(30) NOT NULL,
  dos DATE NOT NULL,
  status TINYINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS organizers (
  email VARCHAR(254) NOT NULL PRIMARY KEY,
  orgname VARCHAR(255) NOT NULL,
  regnumber VARCHAR(100),
  address TEXT,
  city VARCHAR(150),
  dealinsport VARCHAR(255),
  website VARCHAR(512),
  insta VARCHAR(255),
  head VARCHAR(255),
  contact VARCHAR(50),
  picurl TEXT,
  otherinfo TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS players (
  email VARCHAR(254) NOT NULL PRIMARY KEY,
  acardpicurl TEXT,
  profilepicurl TEXT,
  rname VARCHAR(255),
  DOB DATE,
  gender VARCHAR(50),
  address TEXT,
  contact VARCHAR(50),
  game VARCHAR(255),
  otherinfo TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tournaments (
  rid INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  event VARCHAR(255) NOT NULL,
  doe DATE,
  toe TIME,
  adress TEXT,
  city VARCHAR(150),
  sports VARCHAR(150),
  minage TINYINT UNSIGNED,
  maxage TINYINT UNSIGNED,
  lastdate DATE,
  fee DECIMAL(10,2),
  prize VARCHAR(255),
  contact VARCHAR(50),
  INDEX tournaments_city_sports_idx (city, sports),
  INDEX tournaments_email_idx (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users MODIFY password VARCHAR(255) NOT NULL;
