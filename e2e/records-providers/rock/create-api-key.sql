-- Creates a REST key the way Rock's REST Key Detail block does: a person with
-- the REST user record type, a confirmed database login carrying the key, and
-- membership of one security role, which decides what the key may do. Rock
-- refuses security role membership over its REST API, so this is the only way
-- a script can put a key in a role.
-- The last batch expects the ApiKey, KeyName, RoleGroupGuid, RoleGroupName and
-- CreateRole parameters. The role is found by Guid and must carry the name
-- given, so a wrong Guid fails here and never grants another role's rights.
-- With CreateRole set, a role missing from Rock is created with that Guid and
-- name and no permissions. Run every batch on one connection: the temporary
-- procedure lives for the session.

-- Inserts one row and returns its id. Rock adds NOT NULL columns from release
-- to release, often without a database default because Entity Framework fills
-- them in, so every such column the caller leaves out gets its type's zero.
CREATE PROCEDURE #InsertRockRow
    @Table sysname,
    @Values nvarchar(max),
    @Id int OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ObjectId int = OBJECT_ID(N'dbo.' + QUOTENAME(@Table));
    DECLARE @Problem nvarchar(2048);

    -- OPENJSON keys are binary-collated, so names match exactly.
    SELECT @Problem = STRING_AGG(CAST(v.[key] AS nvarchar(max)), N', ')
    FROM OPENJSON(@Values) AS v
    WHERE NOT EXISTS (SELECT 1 FROM sys.columns AS c
        WHERE c.object_id = @ObjectId AND c.name COLLATE Latin1_General_BIN2 = v.[key]);
    IF @Problem IS NOT NULL
    BEGIN
        SET @Problem = CONCAT(@Table, N' has no column ', @Problem, N'.');
        THROW 50000, @Problem, 1;
    END;

    DECLARE @Columns TABLE (ColumnId int PRIMARY KEY, Name sysname, Expression nvarchar(max));
    INSERT INTO @Columns (ColumnId, Name, Expression)
    SELECT
        c.column_id,
        c.name,
        CASE
            WHEN v.[key] IS NOT NULL THEN CAST(N'JSON_VALUE(@Values, N''$."' + c.name + N'"'')' AS nvarchar(max))
            WHEN TYPE_NAME(c.system_type_id) = N'uniqueidentifier' THEN N'NEWID()'
            WHEN TYPE_NAME(c.system_type_id) IN (N'bit', N'tinyint', N'smallint', N'int', N'bigint',
                N'decimal', N'numeric', N'float', N'real', N'money', N'smallmoney') THEN N'0'
            WHEN TYPE_NAME(c.system_type_id) IN (N'date', N'datetime', N'datetime2', N'smalldatetime',
                N'datetimeoffset') THEN N'SYSDATETIME()'
            WHEN TYPE_NAME(c.system_type_id) IN (N'char', N'varchar', N'nchar', N'nvarchar') THEN N''''''
        END
    FROM sys.columns AS c
    LEFT JOIN OPENJSON(@Values) AS v ON v.[key] = c.name COLLATE Latin1_General_BIN2
    WHERE c.object_id = @ObjectId
        AND c.is_identity = 0
        AND c.is_computed = 0
        AND (v.[key] IS NOT NULL OR (c.is_nullable = 0 AND c.default_object_id = 0));

    SELECT @Problem = STRING_AGG(CAST(Name AS nvarchar(max)), N', ') FROM @Columns WHERE Expression IS NULL;
    IF @Problem IS NOT NULL
    BEGIN
        SET @Problem = CONCAT(@Table, N' needs a value for ', @Problem, N'.');
        THROW 50000, @Problem, 1;
    END;

    DECLARE @Sql nvarchar(max) = CONCAT(
        N'INSERT INTO dbo.', QUOTENAME(@Table), N' (',
        (SELECT STRING_AGG(QUOTENAME(Name), N', ') WITHIN GROUP (ORDER BY ColumnId) FROM @Columns),
        N') VALUES (',
        (SELECT STRING_AGG(Expression, N', ') WITHIN GROUP (ORDER BY ColumnId) FROM @Columns),
        N'); SET @Id = CAST(SCOPE_IDENTITY() AS int);');
    EXEC sys.sp_executesql @Sql, N'@Values nvarchar(max), @Id int OUTPUT', @Values = @Values, @Id = @Id OUTPUT;
END;
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @RestUserType int = (SELECT Id FROM dbo.DefinedValue WHERE [Guid] = 'E2261A84-831D-4234-9BE0-4D628BBE751E');
DECLARE @ActiveStatus int = (SELECT Id FROM dbo.DefinedValue WHERE [Guid] = '618F906C-C33D-4FA3-8AEF-E58CB7B63F1E');
DECLARE @DatabaseLogin int = (SELECT Id FROM dbo.EntityType WHERE [Name] = N'Rock.Security.Authentication.Database');
DECLARE @SecurityRoleType int = (SELECT Id FROM dbo.GroupType WHERE [Guid] = 'AECE949F-704C-483E-A4FB-93D5E4720C4C');
DECLARE @MemberRole int = (SELECT Id FROM dbo.GroupTypeRole WHERE [Guid] = '00F3AC1C-71B9-4EE5-A30E-4C48C8A0BF1F');

IF @RestUserType IS NULL OR @ActiveStatus IS NULL OR @DatabaseLogin IS NULL OR @SecurityRoleType IS NULL OR @MemberRole IS NULL
    THROW 50000, N'A Rock system row the key needs is missing.', 1;

DECLARE @RoleGuid uniqueidentifier = TRY_CONVERT(uniqueidentifier, @RoleGroupGuid);
IF @RoleGuid IS NULL
    THROW 50000, N'The role Guid is not a Guid.', 1;

DECLARE @Role int, @RoleType int, @RoleName nvarchar(100), @RoleIsSecurityRole bit;
SELECT @Role = Id, @RoleType = GroupTypeId, @RoleName = [Name], @RoleIsSecurityRole = IsSecurityRole
FROM dbo.[Group] WHERE [Guid] = @RoleGuid;

IF @Role IS NULL AND @CreateRole = 0
    THROW 50000, N'Rock has no group with the role Guid.', 1;
IF @Role IS NOT NULL AND (@RoleName <> @RoleGroupName OR @RoleIsSecurityRole <> 1)
    THROW 50000, N'The group with the role Guid is not the security role named.', 1;

DECLARE @PersonGuid uniqueidentifier = NEWID();
DECLARE @PersonId int, @RowId int, @Values nvarchar(max);

BEGIN TRANSACTION;

IF @Role IS NULL
BEGIN
    SET @Values = (SELECT @SecurityRoleType AS GroupTypeId, @RoleGroupName AS [Name], CAST(1 AS bit) AS IsSecurityRole,
        CAST(1 AS bit) AS IsActive, @RoleGuid AS [Guid] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC #InsertRockRow N'Group', @Values, @Role OUTPUT;
    SET @RoleType = @SecurityRoleType;
END;

SET @Values = (SELECT @KeyName AS LastName, @RestUserType AS RecordTypeValueId,
    @ActiveStatus AS RecordStatusValueId, @PersonGuid AS [Guid] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
EXEC #InsertRockRow N'Person', @Values, @PersonId OUTPUT;

SET @Values = (SELECT @PersonId AS PersonId, @PersonId AS AliasPersonId, @PersonGuid AS AliasPersonGuid
    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
EXEC #InsertRockRow N'PersonAlias', @Values, @RowId OUTPUT;
IF COL_LENGTH(N'dbo.Person', N'PrimaryAliasId') IS NOT NULL
    EXEC sys.sp_executesql N'UPDATE dbo.Person SET PrimaryAliasId = @AliasId WHERE Id = @PersonId',
        N'@AliasId int, @PersonId int', @AliasId = @RowId, @PersonId = @PersonId;

SET @Values = (SELECT CONVERT(nvarchar(36), NEWID()) AS UserName, @ApiKey AS ApiKey, @PersonId AS PersonId,
    @DatabaseLogin AS EntityTypeId, CAST(1 AS bit) AS IsConfirmed FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
EXEC #InsertRockRow N'UserLogin', @Values, @RowId OUTPUT;

-- GroupMemberStatus 1 is Active.
SET @Values = (SELECT @Role AS GroupId, @PersonId AS PersonId, @MemberRole AS GroupRoleId,
    1 AS GroupMemberStatus FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
IF COL_LENGTH(N'dbo.GroupMember', N'GroupTypeId') IS NOT NULL
    SET @Values = JSON_MODIFY(@Values, N'$.GroupTypeId', @RoleType);
EXEC #InsertRockRow N'GroupMember', @Values, @RowId OUTPUT;

COMMIT TRANSACTION;

SELECT @PersonId;
