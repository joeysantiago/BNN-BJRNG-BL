-- A group of people who share tasks (a family, a team). Any accepted member adds and edits the tasks of the group (TaskItems.GroupId); the members are in TaskGroupMembers.
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TaskGroups')
BEGIN
    CREATE TABLE TaskGroups
    (
        Id            INT IDENTITY(1,1) NOT NULL                                                           ,
        Name          NVARCHAR(60)      NOT NULL                                                           ,
        IsActive      BIT               NOT NULL CONSTRAINT DF_TaskGroups_IsActive DEFAULT (1)             ,
        IsSoftDeleted BIT               NOT NULL CONSTRAINT DF_TaskGroups_IsSoftDeleted DEFAULT (0)        ,
        IsDeleted     BIT               NOT NULL CONSTRAINT DF_TaskGroups_IsDeleted DEFAULT (0)            ,
        CreatedBy     INT               NULL                                                               ,
        CreatedOn     DATETIME2         NOT NULL CONSTRAINT DF_TaskGroups_CreatedOn DEFAULT (SYSUTCDATETIME()),
        ModifiedBy    INT               NULL                                                               ,
        ModifiedOn    DATETIME2         NULL                                                               ,

        CONSTRAINT PK_TaskGroups PRIMARY KEY CLUSTERED (Id)
    );
END
GO
