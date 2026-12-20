using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Vannu.Api.Data;

namespace Vannu.Api.Services;

/// <summary>
/// Serialises all state-changing lifecycle work for one order. Every path that
/// can cancel, capture, expire, restock or refund an order takes the same locks
/// in the same order: the order row first, then its payment row. This makes the
/// payment state machine deterministic instead of relying on racy reads.
/// The caller must already have an open transaction; SQL Server releases the
/// locks when that transaction commits or rolls back.
/// </summary>
public static class OrderLock
{
    public static async Task LockAsync(
        AppDbContext db,
        int orderId,
        CancellationToken ct = default)
    {
        var transaction = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("OrderLock requires an active database transaction.");

        var connection = db.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
            await connection.OpenAsync(ct);

        await using var command = connection.CreateCommand();
        command.Transaction = transaction.GetDbTransaction();
        command.CommandText =
            "SELECT [Id] FROM [dbo].[Orders] WITH (UPDLOCK, HOLDLOCK) WHERE [Id] = @id;" +
            "SELECT [Id] FROM [dbo].[Payments] WITH (UPDLOCK, HOLDLOCK) WHERE [OrderId] = @id;";

        var parameter = command.CreateParameter();
        parameter.ParameterName = "@id";
        parameter.Value = orderId;
        command.Parameters.Add(parameter);

        // ExecuteReader (rather than ExecuteNonQuery) guarantees both SELECTs
        // run and acquire their update/hold locks before we continue.
        await using var reader = await command.ExecuteReaderAsync(ct);
        do
        {
            while (await reader.ReadAsync(ct)) { }
        }
        while (await reader.NextResultAsync(ct));
    }
}
