const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPasswordHasher,
} = require("../src/auth/create-password-hasher");

test("password hasher stores a salted scrypt hash and verifies it", async () => {
  const passwordHasher = createPasswordHasher();

  const encoded = await passwordHasher.hash("Correct1!");

  assert.match(encoded, /^scrypt\$\d+\$\d+\$\d+\$[^$]+\$[^$]+$/);
  assert.equal(await passwordHasher.verify("Correct1!", encoded), true);
  assert.equal(await passwordHasher.verify("Wrong1!", encoded), false);
});

test("hashing the same password generates a different salt", async () => {
  const passwordHasher = createPasswordHasher();

  const first = await passwordHasher.hash("Correct1!");
  const second = await passwordHasher.hash("Correct1!");

  assert.notEqual(first, second);
});

test("malformed or non-string hashes fail closed", async () => {
  const passwordHasher = createPasswordHasher();

  assert.equal(await passwordHasher.verify("Correct1!", "not-a-hash"), false);
  assert.equal(await passwordHasher.verify(null, "not-a-hash"), false);
});

test("hashes with unsupported scrypt parameters fail closed", async () => {
  const passwordHasher = createPasswordHasher();
  const malformed = `scrypt$3$8$1$${Buffer.alloc(16, 1).toString("base64url")}$${Buffer.alloc(32, 1).toString("base64url")}`;

  assert.equal(await passwordHasher.verify("Correct1!", malformed), false);
});
