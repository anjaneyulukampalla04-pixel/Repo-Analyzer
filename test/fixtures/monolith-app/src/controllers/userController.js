import { getUserProfile } from '../services/userService.js';

export function registerRoutes(app) {
  app.get('/users/:id', async (req, res) => {
    const user = await getUserProfile(req.params.id);
    res.json(user);
  });
}
