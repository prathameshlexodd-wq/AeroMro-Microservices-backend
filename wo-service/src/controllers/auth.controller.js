// Get user by ID (Used for inter-service validation e.g. technician assignment)
exports.getUserById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true
      }
    });

    if (!user) {
      return res.status(404).json({
        status: "ERROR",
        error: `User with ID '${id}' not found`
      });
    }

    return res.status(200).json({
      status: "SUCCESS",
      data: user
    });
  } catch (error) {
    next(error);
  }
};