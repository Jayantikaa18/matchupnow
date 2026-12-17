const crypto = require("node:crypto");
const express = require("express");
const fileUpload = require("express-fileupload");
const cloudinary = require("cloudinary").v2;
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { createDatabasePool } = require("./database");

const PORT = Number(process.env.PORT) || 2005;

function isConfigured(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function requiredText(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
}

function nullableValue(value) {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && value.trim() === "" ? null : value;
}

function optionalDate(value) {
  const date = nullableValue(value);
  if (date === null) return null;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date ? undefined : date;
}

function optionalInteger(value) {
  const text = nullableValue(value);
  if (text === null) return null;
  if (!/^\d+$/.test(String(text))) return undefined;
  const number = Number(text);
  return Number.isInteger(number) && number >= 0 && number <= 255 ? number : undefined;
}

function dbFailure(res, error) {
  console.error("Database request failed:", error.message);
  if (!res.headersSent) res.status(500).send("Database operation failed");
}

function createHandlers({ db, imageUploader, aiModel }) {
  const app = express();
  const execute = (sql, params = []) => db.execute(sql, params);
  const setUserStatus = (status) => async (req, res) => {
    const email = normalizeEmail(req.query.email);
    if (!email) return res.status(400).send("Email is required");
    try {
      const [result] = await execute("UPDATE users SET status=? WHERE email=?", [status, email]);
      res.send(result.affectedRows ? (status ? "Unblocked..!!" : "Blocked..!!") : "Invalid Email id");
    } catch (error) {
      dbFailure(res, error);
    }
  };

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(fileUpload({
    limits: { fileSize: 5 * 1024 * 1024, files: 2 },
    abortOnLimit: true,
    safeFileNames: true,
    useTempFiles: true,
    tempFileDir: require("node:os").tmpdir(),
  }));
  app.use(express.static(require("node:path").join(__dirname, "public")));
  app.get("/", (req, res) => res.sendFile(require("node:path").join(__dirname, "public", "index.html")));
  app.get("/det", (req, res) => res.sendFile(require("node:path").join(__dirname, "public", "orgDet.html")));

  async function uploadImage(file) {
    if (!file) return null;
    if (!imageUploader) {
      const error = new Error("Image uploads require Cloudinary credentials");
      error.status = 503;
      throw error;
    }

    const result = await imageUploader.upload(file.tempFilePath, {
      folder: "matchupnowx",
      resource_type: "image",
    });
    return result.secure_url;
  }

  async function extractPlayerDetails(file) {
    if (!file || !aiModel) return {};
    const result = await aiModel.generateContent([
      {
        inlineData: {
          data: require("node:fs").readFileSync(file.tempFilePath).toString("base64"),
          mimeType: file.mimetype || "image/jpeg",
        },
      },
      "Read the name, gender, and date of birth from this image. Return only JSON with keys name, gender, and dob; format dob as YYYY-MM-DD. Use empty strings for unreadable values.",
    ]);
    const text = result.response.text().replace(/```(?:json)?|```/g, "").trim();
    const details = JSON.parse(text);
    return {
      name: typeof details.name === "string" ? details.name : "",
      gender: typeof details.gender === "string" ? details.gender : "",
      dob: typeof details.dob === "string" ? details.dob : "",
    };
  }

  function saveUploadedProfile(req, res, next) {
    Promise.all([
      uploadImage(req.files && req.files.acardPic),
      uploadImage(req.files && req.files.pprofilePic),
    ]).then(([cardUrl, profileUrl]) => {
      req.uploadedImages = { cardUrl, profileUrl };
      next();
    }).catch(next);
  }

  app.get("/health", async (req, res) => {
    try {
      await execute("SELECT 1");
      res.json({ status: "ok", database: "connected" });
    } catch (error) {
      console.error("Database health check failed:", error.message);
      res.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  app.post("/signup", async (req, res) => {
    const email = normalizeEmail(req.body.txtEmail);
    const password = typeof req.body.txtPwd === "string" ? req.body.txtPwd : "";
    const userType = requiredText(req.body.comboUser, 30);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254
      || password.length < 8 || password.length > 200
      || !["Player", "Organizer"].includes(userType)) {
      return res.status(400).send("Invalid signup details");
    }

    try {
      const passwordHash = await hashPassword(password);
      await execute(
        "INSERT INTO users (email, password, utype, dos, status) VALUES (?, ?, ?, CURRENT_DATE(), 1)",
        [email, passwordHash, userType],
      );
      res.send("Record Saved Successfully..!!");
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return res.status(409).send("Email is already registered");
      dbFailure(res, error);
    }
  });

  app.post("/login", async (req, res) => {
    const email = normalizeEmail(req.body.Email);
    const password = typeof req.body.Password === "string" ? req.body.Password : "";
    if (!email || !password) return res.send("Invalid");

    try {
      const [users] = await execute(
        "SELECT email, password, utype, status FROM users WHERE email = ? LIMIT 1",
        [email],
      );
      const user = users[0];
      if (!user || !(await verifyPassword(password, user.password))) return res.send("Invalid");
      if (Number(user.status) !== 1) return res.send("Blocked");
      if (!isHashedPassword(user.password)) {
        await execute("UPDATE users SET password = ? WHERE email = ?", [await hashPassword(password), email]);
      }
      res.send(user.utype);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.post("/SendToServer", async (req, res) => {
    const email = normalizeEmail(req.body.txtEmail2);
    const orgname = requiredText(req.body.txtorgname, 255);
    if (!email || !orgname) return res.status(400).send("Email and organization name are required");
    try {
      const picurl = await uploadImage(req.files && req.files.profilePic);
      const values = [
        email, orgname, nullableValue(req.body.txtregnumber), nullableValue(req.body.txtaddress),
        nullableValue(req.body.txtcity), nullableValue(req.body.txtdealinsport),
        nullableValue(req.body.txtwebsite), nullableValue(req.body.txtinsta),
        nullableValue(req.body.txthead), nullableValue(req.body.txtcontact),
        picurl || "nopic.jpg", nullableValue(req.body.txtotherinfo),
      ];
      await execute(
        "INSERT INTO organizers (email, orgname, regnumber, address, city, dealinsport, website, insta, head, contact, picurl, otherinfo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        values,
      );
      res.send("Record Saved Successfully..!!");
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return res.status(409).send("Organizer profile already exists");
      if (error.status) return res.status(error.status).send(error.message);
      dbFailure(res, error);
    }
  });

  app.post("/Modify", async (req, res) => {
    const email = normalizeEmail(req.body.txtEmail2);
    const orgname = requiredText(req.body.txtorgname, 255);
    if (!email || !orgname) return res.status(400).send("Email and organization name are required");
    try {
      const picurl = await uploadImage(req.files && req.files.profilePic) || req.body.hdn || "nopic.jpg";
      const [result] = await execute(
        "UPDATE organizers SET orgname=?, regnumber=?, address=?, city=?, dealinsport=?, website=?, insta=?, head=?, contact=?, picurl=?, otherinfo=? WHERE email=?",
        [
          orgname, nullableValue(req.body.txtregnumber),
          nullableValue(req.body.txtaddress), nullableValue(req.body.txtcity),
          nullableValue(req.body.txtdealinsport), nullableValue(req.body.txtwebsite),
          nullableValue(req.body.txtinsta), nullableValue(req.body.txthead),
          nullableValue(req.body.txtcontact), picurl, nullableValue(req.body.txtotherinfo), email,
        ],
      );
      res.send(result.affectedRows ? "Record updated Successfulllyyy...!!" : "Inavlid email Id");
    } catch (error) {
      if (error.status) return res.status(error.status).send(error.message);
      dbFailure(res, error);
    }
  });

  app.get("/Search", async (req, res) => {
    try {
      const [rows] = await execute("SELECT * FROM organizers WHERE email=?", [normalizeEmail(req.query.txtEmail2)]);
      if (!rows.length) return res.send("No Record Found");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/btnpublishevent", async (req, res) => {
    const email = normalizeEmail(req.query.txtemail4);
    const event = requiredText(req.query.txtevent, 255);
    const minAge = optionalInteger(req.query.txtminage);
    const maxAge = optionalInteger(req.query.txtmaxage);
    const eventDate = optionalDate(req.query.txtdoe);
    const lastDate = optionalDate(req.query.txtlastdate);
    const rawFee = nullableValue(req.query.txtfee);
    const fee = rawFee === null ? null : /^\d{1,8}(?:\.\d{1,2})?$/.test(String(rawFee)) ? String(rawFee) : undefined;
    if (!email || !event || minAge === undefined || maxAge === undefined
      || eventDate === undefined || lastDate === undefined || fee === undefined
      || (minAge !== null && maxAge !== null && minAge > maxAge)) {
      return res.status(400).send("Invalid tournament details");
    }
    try {
      await execute(
        "INSERT INTO tournaments (email, event, doe, toe, adress, city, sports, minage, maxage, lastdate, fee, prize, contact) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          email, event, eventDate, nullableValue(req.query.txttoe),
          nullableValue(req.query.txtaddress), nullableValue(req.query.txtcity),
          nullableValue(req.query.txtsport), minAge, maxAge, lastDate, fee,
          nullableValue(req.query.txtprize), nullableValue(req.query.txtcontact),
        ],
      );
      res.send("Record Saved Successfully..!!");
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch-all-users", async (req, res) => {
    try {
      const [rows] = await execute("SELECT * FROM tournaments WHERE email=?", [normalizeEmail(req.query.emailidKuch)]);
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/delete-one", async (req, res) => {
    try {
      const [result] = await execute("DELETE FROM tournaments WHERE rid=?", [req.query.ridKuch]);
      res.send(result.affectedRows ? `${req.query.ridKuch} Deleted Successfulllyyyy...` : "Invalid Email id");
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.post("/Player-user", saveUploadedProfile, async (req, res) => {
    try {
      const details = await extractPlayerDetails(req.files && req.files.acardPic);
      const name = req.body.inputName || details.name || null;
      const dob = req.body.inputBirth || details.dob || null;
      const gender = req.body.inputGender || details.gender || null;
      const email = normalizeEmail(req.body.inputEmail1);
      if (!email) return res.status(400).send("Email is required");
      const birthDate = optionalDate(dob);
      if (birthDate === undefined) return res.status(400).send("Date of birth must use YYYY-MM-DD format");
      await execute(
        "INSERT INTO players (email, acardpicurl, profilepicurl, rname, DOB, gender, address, contact, game, otherinfo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          email, req.uploadedImages.cardUrl || "nopic.jpg", req.uploadedImages.profileUrl || "nopic.jpg",
          name, birthDate, gender, nullableValue(req.body.inputAdr),
          nullableValue(req.body.inputNum), nullableValue(req.body.inputGame), nullableValue(req.body.inputinfo),
        ],
      );
      res.send("profile complete");
    } catch (error) {
      if (error.status) return res.status(error.status).send(error.message);
      if (error instanceof SyntaxError) return res.status(502).send("Could not read profile details from the image");
      if (error.code === "ER_DUP_ENTRY") return res.status(409).send("Player profile already exists");
      dbFailure(res, error);
    }
  });

  app.post("/ModifyData", saveUploadedProfile, async (req, res) => {
    const email = normalizeEmail(req.body.inputEmail1);
    if (!email) return res.status(400).send("Email is required");
    const birthDate = optionalDate(req.body.inputBirth);
    if (birthDate === undefined) return res.status(400).send("Date of birth must use YYYY-MM-DD format");
    try {
      const [result] = await execute(
        "UPDATE players SET acardpicurl=?, profilepicurl=?, rname=?, DOB=?, gender=?, address=?, contact=?, game=?, otherinfo=? WHERE email=?",
        [
          req.uploadedImages.cardUrl || req.body.hdnAcard || "nopic.jpg",
          req.uploadedImages.profileUrl || req.body.hdnProfile || "nopic.jpg",
          nullableValue(req.body.inputName), birthDate,
          nullableValue(req.body.inputGender), nullableValue(req.body.inputAdr),
          nullableValue(req.body.inputNum), nullableValue(req.body.inputGame),
          nullableValue(req.body.inputinfo), email,
        ],
      );
      res.send(result.affectedRows ? "Record updated successfully!" : "Invalid Email ID");
    } catch (error) {
      if (error.status) return res.status(error.status).send(error.message);
      dbFailure(res, error);
    }
  });

  app.get("/GetData", async (req, res) => {
    try {
      const [rows] = await execute("SELECT * FROM players WHERE email=?", [normalizeEmail(req.query.txtEmail1)]);
      if (!rows.length) return res.send("No Record Found");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch", async (req, res) => {
    try {
      const [rows] = await execute("SELECT email, utype, dos, status FROM users");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-block", setUserStatus(0));
  app.get("/do-unblock", setUserStatus(1));

  app.get("/do-fetch-players", async (req, res) => {
    try {
      const [rows] = await execute("SELECT * FROM players");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch-organizer", async (req, res) => {
    try {
      const [rows] = await execute("SELECT * FROM organizers");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch-explore", async (req, res) => {
    try {
      const [rows] = await execute(
        "SELECT * FROM tournaments WHERE city=? AND sports=?",
        [req.query.kuchCity, req.query.kuchsports],
      );
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch-all-cities", async (req, res) => {
    try {
      const [rows] = await execute("SELECT DISTINCT city FROM tournaments");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  app.get("/do-fetch-all-sports", async (req, res) => {
    try {
      const [rows] = await execute("SELECT DISTINCT sports FROM tournaments");
      res.json(rows);
    } catch (error) {
      dbFailure(res, error);
    }
  });

  const changePassword = async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const oldPassword = typeof req.body.oldpwd === "string" ? req.body.oldpwd : "";
    const newPassword = typeof req.body.newpwd === "string" ? req.body.newpwd : "";
    if (!email || !oldPassword || newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).send("Invalid password change details");
    }

    try {
      const [users] = await execute("SELECT password FROM users WHERE email=? LIMIT 1", [email]);
      if (!users[0] || !(await verifyPassword(oldPassword, users[0].password))) {
        return res.send("Invalid Email Id");
      }
      await execute("UPDATE users SET password=? WHERE email=?", [await hashPassword(newPassword), email]);
      res.send(" Password Changed");
    } catch (error) {
      dbFailure(res, error);
    }
  };
  app.post("/do-change-password", changePassword);
  app.get("/do-change-password", (req, res) => {
    req.body = req.query;
    return changePassword(req, res);
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error("Request failed:", error.message);
    const status = error.status || (error.code === "LIMIT_FILE_SIZE" ? 413 : 500);
    res.status(status).send(status === 500 ? "Request failed" : error.message);
  });

  return app;
}

function isHashedPassword(value) {
  return typeof value === "string" && value.startsWith("scrypt$");
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
  });
  return `scrypt$${salt}$${derivedKey.toString("hex")}`;
}

async function verifyPassword(password, storedValue) {
  if (isHashedPassword(storedValue)) {
    const [, salt, expectedHex] = storedValue.split("$");
    if (!salt || !expectedHex || !/^[a-f0-9]{128}$/i.test(expectedHex)) return false;
    const actual = await new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
    });
    return crypto.timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
  }
  return typeof storedValue === "string" && storedValue === password;
}

function startServer() {
  let pool;
  try {
    pool = createDatabasePool();
  } catch (error) {
    console.error("Server configuration error:", error.message);
    process.exitCode = 1;
    return;
  }
  const db = pool.promise();
  const cloudinaryConfigured = [
    process.env.CLOUDINARY_CLOUD_NAME,
    process.env.CLOUDINARY_API_KEY,
    process.env.CLOUDINARY_API_SECRET,
  ].every(isConfigured);

  if (cloudinaryConfigured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  const aiModel = isConfigured(process.env.GEMINI_API_KEY)
    ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: "gemini-2.0-flash" })
    : null;
  const serverApp = createHandlers({
    db,
    imageUploader: cloudinaryConfigured ? cloudinary.uploader : null,
    aiModel,
  });

  db.query("SELECT 1")
    .then(() => {
      const server = serverApp.listen(PORT, () => {
        console.log(`Server listening on port ${PORT}; database connection verified.`);
      });
      const shutdown = () => {
        server.close(() => pool.end(() => process.exit(0)));
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    })
    .catch((error) => {
      console.error("Unable to connect to the configured MySQL database:", error.message);
      pool.end(() => process.exit(1));
    });
}

if (require.main === module) startServer();

module.exports = { createHandlers, hashPassword, verifyPassword };
