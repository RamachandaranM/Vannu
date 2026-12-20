using Microsoft.EntityFrameworkCore;

namespace Vannu.Api.Data;

/// <summary>
/// Applies EF Core migrations and safely baselines databases that were created
/// by the old EnsureCreated() startup path. A baseline marks the initial
/// migration as applied, so only later migrations run against the existing schema.
/// </summary>
public static class DatabaseInitializer
{
    public static async Task InitializeAsync(
        AppDbContext db,
        IConfiguration config,
        ILogger logger,
        CancellationToken ct = default)
    {
        var autoMigrate = config.GetValue("Database:AutoMigrate", false);
        var allMigrations = db.Database.GetMigrations().ToList();
        if (allMigrations.Count == 0)
        {
            logger.LogWarning("No EF Core migrations found — database schema was not updated.");
            return;
        }

        /* A fresh SQL Server has no database yet. CanConnectAsync returns false in
           that case, and the history/table probes below would fail with error 4060
           ("Cannot open database") before EF ever gets a chance to create it.
           MigrateAsync creates the database and applies every migration, so the
           legacy-baseline logic is only relevant when the database already exists. */
        if (!await db.Database.CanConnectAsync(ct))
        {
            if (!autoMigrate)
            {
                throw new InvalidOperationException(
                    "The database does not exist or cannot be reached. Create it and apply " +
                    "migrations with `dotnet ef database update` or set Database__AutoMigrate=true.");
            }

            logger.LogInformation("Database does not exist yet — creating it and applying all migrations.");
            await db.Database.MigrateAsync(ct);
            logger.LogInformation("Database created and migrations applied.");
            return;
        }

        var historyExists = await TableExistsAsync(db, "__EFMigrationsHistory", ct);
        var appTablesExist = await TableExistsAsync(db, "Orders", ct);

        if (!historyExists && appTablesExist)
        {
            // The dev database predates migrations (EnsureCreated). Mark the
            // initial migration as applied so it doesn't try to recreate tables.
            var baseline = allMigrations[0];
            logger.LogWarning(
                "Existing database has no migration history — baselining {Migration}.", baseline);

            await db.Database.ExecuteSqlRawAsync(
                """
                IF OBJECT_ID(N'[__EFMigrationsHistory]') IS NULL
                CREATE TABLE [__EFMigrationsHistory] (
                    [MigrationId] nvarchar(150) NOT NULL PRIMARY KEY,
                    [ProductVersion] nvarchar(32) NOT NULL
                );
                """, ct);

            await db.Database.ExecuteSqlRawAsync(
                """
                IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = {0})
                INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
                VALUES ({0}, {1});
                """, baseline, "10.0.0");
        }

        var pending = (await db.Database.GetPendingMigrationsAsync(ct)).ToList();
        if (pending.Count == 0)
        {
            logger.LogInformation("Database schema is up to date.");
            return;
        }

        if (!autoMigrate)
        {
            throw new InvalidOperationException(
                $"Database has {pending.Count} pending migration(s): {string.Join(", ", pending)}. " +
                "Apply them with `dotnet ef database update` or set Database__AutoMigrate=true.");
        }

        logger.LogInformation(
            "Applying {Count} database migration(s): {Migrations}",
            pending.Count, string.Join(", ", pending));
        await db.Database.MigrateAsync(ct);
        logger.LogInformation("Database migrations applied.");
    }

    private static async Task<bool> TableExistsAsync(
        AppDbContext db, string table, CancellationToken ct)
    {
        var connection = db.Database.GetDbConnection();
        var shouldClose = connection.State != System.Data.ConnectionState.Open;
        if (shouldClose) await connection.OpenAsync(ct);

        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText =
                "SELECT CASE WHEN EXISTS (SELECT 1 FROM sys.tables WHERE name = @table) THEN 1 ELSE 0 END";
            var parameter = command.CreateParameter();
            parameter.ParameterName = "@table";
            parameter.Value = table;
            command.Parameters.Add(parameter);
            return Convert.ToInt32(await command.ExecuteScalarAsync(ct)) == 1;
        }
        finally
        {
            if (shouldClose) await connection.CloseAsync();
        }
    }
}
