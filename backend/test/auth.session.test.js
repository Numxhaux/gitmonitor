const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const User = require("../src/models/User.model");

const originalMethods = {
  userFindOne: User.findOne,
  userCreate: User.create,
  bcryptHash: bcrypt.hash,
  bcryptCompare: bcrypt.compare,
};
const originalJwtSecret = process.env.JWT_SECRET_KEY;
process.env.JWT_SECRET_KEY = "test-jwt-secret";

let loginUser = null;
User.findOne = () => {
  if (!loginUser) return Promise.resolve(null);
  return {
    select: async () => loginUser,
  };
};
User.create = async (data) => ({ _id: "new-user-id", ...data });
bcrypt.hash = async () => "hashed-password";
bcrypt.compare = async () => true;
delete require.cache[require.resolve("../src/controllers/auth.controller")];
const { register, login } = require("../src/controllers/auth.controller");

test.after(() => {
  User.findOne = originalMethods.userFindOne;
  User.create = originalMethods.userCreate;
  bcrypt.hash = originalMethods.bcryptHash;
  bcrypt.compare = originalMethods.bcryptCompare;
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET_KEY;
  else process.env.JWT_SECRET_KEY = originalJwtSecret;
  delete require.cache[require.resolve("../src/controllers/auth.controller")];
});

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const assertThreeDayToken = (token) => {
  const decoded = jwt.decode(token);
  assert.equal(decoded.exp - decoded.iat, 3 * 24 * 60 * 60);
};

test("registration issues a three-day login token", async () => {
  loginUser = null;
  const response = createResponse();

  await register(
    { body: { username: "test-user", email: "test@example.com", password: "password" } },
    response
  );

  assert.equal(response.statusCode, 201);
  assertThreeDayToken(response.body.token);
});

test("login issues a three-day login token", async () => {
  loginUser = {
    _id: "existing-user-id",
    username: "test-user",
    email: "test@example.com",
    password: "hashed-password",
  };
  const response = createResponse();

  await login(
    { body: { email: "test@example.com", password: "password" } },
    response
  );

  assert.equal(response.statusCode, 200);
  assertThreeDayToken(response.body.token);
});
