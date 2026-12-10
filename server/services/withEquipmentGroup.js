const mongoose = require("mongoose");
const EquipmentGroup = require("../models/EquipmentGroup");

async function withEquipmentGroup(companyId, groupId, operation) {
    if (groupId === null) {
        return { value: await operation(null) };
    }

    return mongoose.connection.transaction(async session => {
        const group = await EquipmentGroup.findOneAndUpdate(
            { _id: groupId, companyId },
            { $inc: { __v: 1 } },
            { session }
        ).select("_id");

        if (!group) return { groupMissing: true };

        return { value: await operation(session) };
    });
}

module.exports = withEquipmentGroup;
