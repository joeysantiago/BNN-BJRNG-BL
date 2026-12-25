-- The people of a task group. UserId is the common account (Users.Id); InvitedWith is the e-mail or mobile number the admin typed.
-- Role: admin | member (the admin renames and deletes the group, invites and removes people, and deletes any task of the group). Status: pending | accepted | declined. ExpiresOn (UTC) is optional: after it the person is out of the group (NULL = never); inviting again sets a new one.
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TaskGroupMembers')
BEGIN
    CREATE TABLE TaskGroupMembers
    (
        Id            INT IDENTITY(1,1) NOT NULL                                                                  ,
        GroupId       INT               NOT NULL                                                                  ,
        UserId        INT               NOT NULL                                                                  ,
        InvitedWith   NVARCHAR(256)     NOT NULL                                                                  ,
        Role          VARCHAR(10)       NOT NULL                                                                  ,
        Status        VARCHAR(10)       NOT NULL                                                                  ,
        RespondedOn   DATETIME2         NULL                                                                      ,
        ExpiresOn     DATETIME2         NULL                                                                      ,
        IsActive      BIT               NOT NULL CONSTRAINT DF_TaskGroupMembers_IsActive DEFAULT (1)              ,
        IsSoftDeleted BIT               NOT NULL CONSTRAINT DF_TaskGroupMembers_IsSoftDeleted DEFAULT (0)         ,
        IsDeleted     BIT               NOT NULL CONSTRAINT DF_TaskGroupMembers_IsDeleted DEFAULT (0)             ,
        CreatedBy     INT               NULL                                                                      ,
        CreatedOn     DATETIME2         NOT NULL CONSTRAINT DF_TaskGroupMembers_CreatedOn DEFAULT (SYSUTCDATETIME()),
        ModifiedBy    INT               NULL                                                                      ,
        ModifiedOn    DATETIME2         NULL                                                                      ,

        CONSTRAINT PK_TaskGroupMembers PRIMARY KEY CLUSTERED (Id),
        CONSTRAINT FK_TaskGroupMembers_TaskGroups_GroupId FOREIGN KEY (GroupId) REFERENCES TaskGroups (Id),
        CONSTRAINT FK_TaskGroupMembers_Users_UserId FOREIGN KEY (UserId) REFERENCES Users (Id)
    );

    CREATE UNIQUE INDEX UX_TaskGroupMembers_GroupId_UserId ON TaskGroupMembers (GroupId, UserId);
    CREATE INDEX IX_TaskGroupMembers_UserId_Status ON TaskGroupMembers (UserId, Status);
END
GO
