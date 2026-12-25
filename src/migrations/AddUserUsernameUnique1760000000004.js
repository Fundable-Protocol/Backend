const { MigrationInterface } = require("typeorm")

module.exports = class AddUserUsernameUnique1760000000004 {
  name = "AddUserUsernameUnique1760000000004"

  async up(queryRunner) {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User" ("username")
    `)
  }

  async down(queryRunner) {
    await queryRunner.query(`DROP INDEX IF EXISTS "User_username_key"`)
  }
}
